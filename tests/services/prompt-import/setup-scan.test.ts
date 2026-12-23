import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'path';
import { SessionSearch } from '../../../src/services/sqlite/SessionSearch.js';
import { SessionStore } from '../../../src/services/sqlite/SessionStore.js';
import { SetupScan, type SetupScanState } from '../../../src/services/prompt-import/setup-scan.js';
import { SettingsDefaultsManager } from '../../../src/shared/SettingsDefaultsManager.js';
import { _resetRedactionConfigCache } from '../../../src/utils/redaction.js';

const FIXTURE_HOME = join(import.meta.dir, '..', '..', 'fixtures', 'prompt-import', 'home');
const NOW = Date.parse('2026-10-10T00:00:00.000Z');
const CLAUDE_SESSION = '11111111-aaaa-bbbb-cccc-000000000001';

let store: SessionStore;

function setupScan() {
  return new SetupScan({
    getStore: () => store,
    now: () => NOW,
    scanOptions: { homeDirectory: FIXTURE_HOME, resolveProject: cwd => (cwd ?? 'unknown').split('/').pop()! },
  });
}

function counts(state: SetupScanState) {
  return Object.fromEntries(state.agents.map(agent => [agent.id, { prompts: agent.prompts, fromMemory: agent.fromMemory, fromTranscripts: agent.fromTranscripts }]));
}

function promptRows(contentSessionId: string): Array<{ prompt_text: string; created_at_epoch: number; native_prompt_id: string | null }> {
  return store.db.prepare(`SELECT up.prompt_text, up.created_at_epoch, up.native_prompt_id FROM user_prompts up
    JOIN sdk_sessions s ON s.id = up.session_db_id WHERE s.content_session_id = ? ORDER BY up.created_at_epoch, up.id`).all(contentSessionId) as any;
}

/** What claude-mem's hooks record: an unkeyed prompt row, stamped a moment after the transcript line. */
function hookRecorded(platform: string, contentSessionId: string, project: string, text: string, at: string) {
  const sessionDbId = store.createSDKSession(contentSessionId, project, text, undefined, platform);
  const promptNumber = store.getPromptNumberFromUserPrompts(contentSessionId, sessionDbId) + 1;
  store.saveUserPrompt(contentSessionId, promptNumber, text, sessionDbId, undefined, undefined, Date.parse(at));
}

beforeEach(() => { store = new SessionStore(':memory:'); });
afterEach(() => { store.close(); });

describe('setup prompt scan', () => {
  it('imports Claude worktree prompts under the same project key as live capture', async () => {
    const root = mkdtempSync(join(tmpdir(), 'setup-worktree-prompts-'));
    const repo = join(root, 'app');
    const worktree = join(root, 'feature');
    const nested = join(worktree, 'src');
    const profile = join(root, 'claude-profile');
    const previousProfile = process.env.CLAUDE_CONFIG_DIR;
    const previousNameSource = process.env.CLAUDE_MEM_PROJECT_NAME_SOURCE;
    const previousEnvironments = process.env.CLAUDE_MEM_PROJECT_ENVIRONMENTS;
    process.env.CLAUDE_CONFIG_DIR = profile;
    process.env.CLAUDE_MEM_PROJECT_NAME_SOURCE = 'path';
    process.env.CLAUDE_MEM_PROJECT_ENVIRONMENTS = '[]';
    try {
      const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'ignore' });
      mkdirSync(repo);
      git('init', '-q', '-b', 'main');
      git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com',
        '-c', 'commit.gpgsign=false', 'commit', '-qm', 'initial', '--allow-empty');
      git('worktree', 'add', '-qb', 'feature', worktree);
      mkdirSync(nested);

      const projects = join(profile, 'projects', '-fixture');
      mkdirSync(projects, { recursive: true });
      for (const [cwd, sessionId, text] of [
        [repo, CLAUDE_SESSION, 'Keep ordinary checkout history'],
        [nested, '11111111-aaaa-bbbb-cccc-000000000002', 'Keep linked checkout history'],
      ]) {
        writeFileSync(join(projects, `${sessionId}.jsonl`), JSON.stringify({
          type: 'user', message: { role: 'user', content: text }, uuid: sessionId + '-first-prompt',
          timestamp: '2026-10-01T10:01:00.000Z', origin: { kind: 'human' },
          promptSource: 'typed', entrypoint: 'cli', cwd, sessionId,
        }) + '\n');
      }

      const scan = new SetupScan({
        getStore: () => store, now: () => NOW, detectAgents: async () => [],
        scanOptions: { agents: ['claude-code'], excludedProjects: '' },
      });
      scan.start();
      expect(await scan.finished()).toMatchObject({ phase: 'done', added: 2 });

      const search = new SessionSearch(store.db);
      const promptsIn = (project: string) =>
        search.searchUserPrompts(undefined, { project }).map(prompt => prompt.prompt_text);
      expect(promptsIn('app')).toEqual(['Keep ordinary checkout history']);
      expect([promptsIn('app/feature'), promptsIn('feature')]).toEqual([['Keep linked checkout history'], []]);

      scan.start();
      expect(await scan.finished()).toMatchObject({ phase: 'done', added: 0 });
      expect(promptsIn('app/feature')).toEqual(['Keep linked checkout history']);
    } finally {
      if (previousProfile === undefined) delete process.env.CLAUDE_CONFIG_DIR;
      else process.env.CLAUDE_CONFIG_DIR = previousProfile;
      if (previousNameSource === undefined) delete process.env.CLAUDE_MEM_PROJECT_NAME_SOURCE;
      else process.env.CLAUDE_MEM_PROJECT_NAME_SOURCE = previousNameSource;
      if (previousEnvironments === undefined) delete process.env.CLAUDE_MEM_PROJECT_ENVIRONMENTS;
      else process.env.CLAUDE_MEM_PROJECT_ENVIRONMENTS = previousEnvironments;
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('marks each found agent that cannot run setup, with the detection\'s reason (Gemini credentials Google refuses)', async () => {
    const reason = "Gemini is installed, but this Google account can't use it: This client is no longer supported for Gemini Code Assist for individuals.";
    const scan = new SetupScan({
      getStore: () => store, now: () => NOW,
      scanOptions: { homeDirectory: FIXTURE_HOME, resolveProject: cwd => (cwd ?? 'unknown').split('/').pop()! },
      detectAgents: async () => [
        { id: 'claude-code', path: '/bin/claude', authenticated: true, reason: 'logged in' },
        { id: 'codex', path: null, authenticated: false, reason: 'not installed: `codex` is not on PATH' },
        { id: 'gemini', path: '/bin/gemini', authenticated: false, reason },
      ],
    });
    scan.start();
    const state = await scan.finished();
    const runners = Object.fromEntries(state.agents.map(agent => [agent.id, [agent.detected, agent.canRunSetup, agent.cannotRunReason]]));
    expect(runners).toEqual({
      'claude-code': [true, true, null],
      codex: [true, false, 'not installed: `codex` is not on PATH'],
      'gemini-cli': [true, false, reason],
      opencode: [true, null, null],
    });
  });

  it('new install: an empty DB is filled from every agent transcript, and a re-scan adds nothing', async () => {
    const scan = setupScan();
    const events: SetupScanState[] = [];
    scan.subscribe(state => events.push(state));
    scan.start();
    const state = await scan.finished();

    expect(state).toMatchObject({ phase: 'done', done: true, percent: 100, added: 11, error: null, skippedSources: 0 });
    expect(counts(state)).toEqual({
      'claude-code': { prompts: 5, fromMemory: 0, fromTranscripts: 5 },
      codex: { prompts: 1, fromMemory: 0, fromTranscripts: 1 },
      'gemini-cli': { prompts: 4, fromMemory: 0, fromTranscripts: 4 },
      opencode: { prompts: 1, fromMemory: 0, fromTranscripts: 1 },
    });
    expect(events.map(event => event.phase)).toEqual(expect.arrayContaining(['reading', 'checking', 'saving', 'done']));
    expect(events.filter(event => event.done).every(event => event.phase === 'done')).toBe(true);

    // Stored with the transcript's own time, under a finished session, with the transcript's key.
    expect(promptRows(CLAUDE_SESSION).map(row => row.prompt_text)).toEqual(['make the scan screen show each agent', '/claude-mem:do PLAN.md', 'continue', 'continue', 'ship it']);
    expect(promptRows(CLAUDE_SESSION)[0]).toMatchObject({ created_at_epoch: Date.parse('2026-10-01T10:01:00.000Z'), native_prompt_id: 'transcript:u-typed-1' });
    const session = store.db.prepare(`SELECT status, platform_source, project FROM sdk_sessions WHERE content_session_id = ?`).get('codex-interactive-1');
    expect(session).toEqual({ status: 'completed', platform_source: 'codex', project: 'beta' });

    scan.start();
    const again = await scan.finished();
    expect(again.added).toBe(0);
    expect(counts(again)).toEqual(counts(state));
    expect((store.db.prepare('SELECT COUNT(*) AS n FROM user_prompts').get() as { n: number }).n).toBe(11);
  });

  it('upgrade: prompts the hooks already recorded are matched, never stored twice, and counted as from memory', async () => {
    hookRecorded('claude', CLAUDE_SESSION, 'alpha', 'make the scan screen show each agent', '2026-10-01T10:01:02.000Z');
    hookRecorded('claude', CLAUDE_SESSION, 'alpha', 'Reply with ok', '2026-10-01T10:03:00.500Z'); // headless turn: not typed by the owner
    hookRecorded('claude', CLAUDE_SESSION, 'alpha', '/do PLAN.md', '2026-10-01T10:10:00.030Z'); // the hook's short command form
    hookRecorded('claude', CLAUDE_SESSION, 'alpha', 'continue', '2026-10-01T10:20:01.000Z'); // only the first of two "continue"s
    hookRecorded('claude', 'session-older-than-its-transcript', 'alpha', 'plan the funnel', '2026-10-05T09:00:00.000Z');
    hookRecorded('codex', 'codex-interactive-1', 'beta', 'fix the flaky test in beta', '2026-10-02T10:01:00.010Z');

    const scan = setupScan();
    scan.start();
    const state = await scan.finished();

    expect(state.added).toBe(7);
    expect(counts(state)).toEqual({
      'claude-code': { prompts: 6, fromMemory: 4, fromTranscripts: 2 },
      codex: { prompts: 1, fromMemory: 1, fromTranscripts: 0 },
      'gemini-cli': { prompts: 4, fromMemory: 0, fromTranscripts: 4 },
      opencode: { prompts: 1, fromMemory: 0, fromTranscripts: 1 },
    });
    expect(promptRows(CLAUDE_SESSION).map(row => [row.prompt_text, row.native_prompt_id])).toEqual([
      ['make the scan screen show each agent', null],
      ['Reply with ok', null],
      ['/do PLAN.md', null],
      ['continue', null],
      ['continue', 'transcript:u-continue-2'],
      ['ship it', 'transcript:u-blocks'],
    ]);
    expect(promptRows('codex-interactive-1')).toHaveLength(1);

    scan.start();
    const again = await scan.finished();
    expect(again.added).toBe(0);
    expect(counts(again)).toEqual(counts(state));
    expect(promptRows(CLAUDE_SESSION)).toHaveLength(6);
  });

  it('memory-only prompts get the current tag stripping and redaction before extraction', async () => {
    // Stored while redaction was off; redaction is turned on before setup reads it.
    hookRecorded('claude', 'session-older-than-its-transcript', 'alpha', 'plan the funnel with sk-ABCDEFGHIJ1234567890abcdef <private>my secret</private>', '2026-10-05T09:00:00.000Z');
    const loadSpy = spyOn(SettingsDefaultsManager, 'loadFromFile').mockImplementation(() => ({ ...SettingsDefaultsManager.getAllDefaults(), CLAUDE_MEM_REDACT_ENABLED: 'true' }));
    _resetRedactionConfigCache();
    try {
      const scan = setupScan();
      scan.start();
      const state = await scan.finished();
      for (const text of state.recentPrompts.map(prompt => prompt.text)) {
        expect(text).not.toContain('sk-ABCDEFGHIJ1234567890abcdef');
        expect(text).not.toContain('my secret');
      }
    } finally { loadSpy.mockRestore(); _resetRedactionConfigCache(); }
  });

  it('a failing store ends the scan as failed, never as a finished result', async () => {
    const scan = new SetupScan({
      getStore: () => { throw new Error('database is locked'); },
      now: () => NOW,
      scanOptions: { homeDirectory: FIXTURE_HOME },
    });
    scan.start();
    const state = await scan.finished();
    expect(state).toMatchObject({ phase: 'failed', done: true, error: 'database is locked' });
    expect(state.agents.every(agent => agent.prompts === 0)).toBe(true);
  });
});

describe('setup prompt scan: organizing with the owner\'s own AI', () => {
  /** A scan whose local extraction the test finishes by hand, like a refresh still working through a backlog. */
  function organizingScan(organizingWaitMs: number) {
    const scan = new SetupScan({
      getStore: () => store, now: () => NOW, organizingWaitMs,
      scanOptions: { homeDirectory: FIXTURE_HOME, resolveProject: cwd => (cwd ?? 'unknown').split('/').pop()! },
    });
    let calls = 0;
    let settle!: (finished: boolean) => void;
    let fail!: (error: Error) => void;
    scan.setLocalExtractor(() => {
      calls++;
      return new Promise<boolean>((resolve, reject) => { settle = resolve; fail = reject; });
    });
    const phase = (wanted: SetupScanState['phase']) => new Promise<void>(resolve => {
      if (scan.state().phase === wanted) return resolve();
      const stop = scan.subscribe(state => { if (state.phase === wanted) { stop(); resolve(); } });
    });
    return { scan, phase, calls: () => calls, settle: (finished: boolean) => settle(finished), fail: (error: Error) => fail(error) };
  }

  it('finishes in place when the refresh ends within the wait limit', async () => {
    const { scan, phase, settle } = organizingScan(60_000);
    scan.start();
    await phase('organizing');
    expect(scan.state()).toMatchObject({ percent: 98, done: false });
    settle(true);
    expect(await scan.finished()).toMatchObject({ phase: 'done', done: true, percent: 100 });
  });

  it('moves on after the wait limit and leaves the refresh running in the background', async () => {
    const { scan, settle, calls } = organizingScan(15);
    scan.start();
    expect(await scan.finished()).toMatchObject({ phase: 'done', done: true, percent: 100, error: null });
    settle(true);
    await Bun.sleep(0);
    expect(scan.state()).toMatchObject({ phase: 'done', done: true, error: null });
    expect(calls()).toBe(1);
  });

  it('keeps a finished scan finished when the background refresh later fails', async () => {
    const { scan, fail } = organizingScan(15);
    scan.start();
    await scan.finished();
    fail(new Error('the agent stopped'));
    await Bun.sleep(0);
    expect(scan.state()).toMatchObject({ phase: 'done', error: null });
  });

  it('Continue ends the wait at once and the refresh keeps running in the background', async () => {
    const { scan, phase, settle, calls } = organizingScan(60_000);
    scan.start();
    await phase('organizing');
    // The page's Continue must answer the finished scan, not the organizing state it interrupts.
    expect(await scan.continueNow()).toMatchObject({ phase: 'done', done: true, percent: 100, error: null });
    expect(calls()).toBe(1);
    // The refresh was not abandoned with the wait: a new scan joins it instead of starting a second one.
    scan.start();
    await phase('organizing');
    expect(calls()).toBe(1);
    settle(true);
    await Bun.sleep(0);
    expect(scan.state()).toMatchObject({ phase: 'done', error: null });
  });

  it('a second scan joins the refresh still running in the background instead of starting another', async () => {
    const { scan, phase, settle, calls } = organizingScan(15);
    scan.start();
    await scan.finished();
    scan.start();
    await phase('organizing');
    settle(true);
    expect(await scan.finished()).toMatchObject({ phase: 'done' });
    expect(calls()).toBe(1);
  });
});
