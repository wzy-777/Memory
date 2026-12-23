# Native harness integrations

Memory provider selection and account sign-in follow the existing installer flow.

## OpenCode CLI release check

Run the **OpenCode live harness smoke** workflow on a branch to check the pinned v1 and v2 clients. For a local check after `npm run build`, run `python3 scripts/smoke-opencode-live.py /absolute/path/to/opencode` once for each supported major version. Use the binaries you want to verify, since the check uses the host's reported version to select the plugin and provider configuration.

The check uses a temporary OpenCode profile, a local worker, two temporary Git repositories, and a scripted model on loopback. It verifies prompt and file-read capture, a fresh session's automatic project context, isolation from an unrelated checkout, and native explicit retrieval. It needs Bun, Python, and Git. OpenCode may download its public provider dependencies on a cold run. Configurations and model credentials from the user's installed profile are not used.

## DeepSeek Harness

Install DSH and its package manager (`pnpm`) first, then:

```sh
npx claude-mem install --ide dsh --dsh-profile web
```

`web` is the default profile for DSH 0.2; start it with `dsh web`. Choose another profile with `--dsh-profile`, including an existing `tui` profile on an older host. The installer uses DSH's own `plugin --profile <name> add --workspace-root` command to install the bundled `@claude-mem/dsh` package in that profile's pnpm workspace. Restart DSH and start or restart the Claude-Mem worker. The plugin awaits DSH's `agent/created` event to inject checkout context before the first turn. Smart search follows `mem_search` → `mem_timeline` → selected `mem_get_observations`. It offers `mem_search`, `mem_timeline`, `mem_get_observations`, `mem_save`, and `mem_context`.

Automatic capture belongs to the worker's existing DSH transcript watcher. The installer adds one managed watch under `~/.dsh/sessions` (`DSH_HOME` overrides the directory), using the configured `CLAUDE_MEM_TRANSCRIPTS_CONFIG_PATH`. New installations start at the end of existing transcripts, avoiding an unexpected historical import. Current and legacy tool results use the real session-header ID, which survives a watcher restart, and `turn/end` summarizes once per turn. Failed DSH tool results (`isError: true`) are stored as structured `{ is_error: true, error, validationIssues? }` payloads with canonicalized built-in tool names so failed writes/edits do not receive file-evidence credit; reinstalling refreshes the managed `dsh` schema while leaving user-managed watches untouched. Existing user-managed DSH watches remain authoritative and are preserved during uninstall. Plugin ingestion and plugin summarization are off by default; when plugin `ingest` is opted in, failed tool results are saved with `<private>` tags stripped and `is_error` / bounded `validationIssues` metadata.

The plugin uses the worker's configured address and timeout. `DSH_MEM_BASE_URL` or the plugin's `baseUrl` configuration can point recall at another worker; a remote address does not auto-start a local worker. Remote recall does not change the local transcript watch.

This integration adapts [Bleed00/dsh-claude-mem](https://github.com/Bleed00/dsh-claude-mem), by Bleed00, under Apache-2.0. Its complete project Apache license, Bleed00 attribution, project notice, and all eight bundled dependency licenses ship with the local package passed to DSH.

## Diagnostics and limits

Use `npx claude-mem doctor` if the worker is unavailable. DSH honors persisted worker settings and environment overrides. A missing native bundle or failed DSH package-manager command is reported as an install failure. If the plugin installs but transcript setup is incomplete, the installer reports a warning with a retry command. Explicitly disabled transcript capture is preserved and reported.

DSH currently requires `--runtime worker`; the installer rejects this combination with server runtime before copying files. Full `npx claude-mem uninstall` removes the DSH plugin from recorded profiles and the managed watch while retaining unrelated host settings.

Source changes require `npm run build` before packing or installing from a checkout. Native bundles are produced by the release build and included in the npm package. The build preflights DSH attribution before output writes. Marketplace copies include the current root `LICENSE` and `NOTICE` pair.
