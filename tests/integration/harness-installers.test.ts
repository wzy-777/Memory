import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { canonicalIntegrationId } from '../../src/shared/integration-id.js';
import { readProjectAttribution, replaceOwnedFiles } from '../../src/shared/owned-file-install.js';
import { installDshTranscriptWatch, uninstallDshTranscriptWatch, dshWatchConfigPath } from '../../src/services/integrations/DeepSeekHarnessInstaller.js';

let dir: string;
let previous: Record<string, string | undefined>;
const keys = ['DSH_HOME', 'CLAUDE_MEM_DEV_HOOK_SOURCE', 'CLAUDE_MEM_TRANSCRIPTS_CONFIG_PATH', 'PATH', 'DSH_TEST_LOG', 'DSH_TEST_FAIL'];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cmem-harness-install-'));
  previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  process.env.DSH_HOME = join(dir, 'dsh-home');
  process.env.CLAUDE_MEM_DEV_HOOK_SOURCE = '1';
  process.env.CLAUDE_MEM_TRANSCRIPTS_CONFIG_PATH = join(dir, 'custom', 'watch.json');
});
afterEach(() => {
  for (const key of keys) { if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key]; }
  rmSync(dir, { recursive: true, force: true });
});
function writeConfig(value: any): void {
  mkdirSync(join(dir, 'custom'), { recursive: true });
  writeFileSync(dshWatchConfigPath(), JSON.stringify(value));
}
const readConfig = () => JSON.parse(readFileSync(dshWatchConfigPath(), 'utf8'));
function fakeDsh(): void {
  const bin = join(dir, 'bin'); mkdirSync(bin);
  writeFileSync(join(bin, 'dsh'), '#!/usr/bin/env node\n' +
    'const fs=require("node:fs");fs.appendFileSync(process.env.DSH_TEST_LOG,JSON.stringify(process.argv.slice(2))+"\\n");process.exit(process.env.DSH_TEST_FAIL==="1"?1:0);\n', { mode: 0o755 });
  process.env.PATH = bin + ':' + process.env.PATH;
  process.env.DSH_TEST_LOG = join(dir, 'dsh-calls.jsonl');
}

function runIsolatedDsh(script: string, missing?: string): any {
  // A fresh process resolves DATA_DIR before importing the installer. Neither
  // test depends on a prior build or can touch the user's profile marker.
  const checkout = join(dir, 'checkout');
  const fixture = join(checkout, 'dsh');
  mkdirSync(join(fixture, 'lib'), { recursive: true });
  for (const file of ['package.json', 'transcript-schema.json', 'LICENSE', 'NOTICE', 'THIRD-PARTY-LICENSES.txt']) {
    writeFileSync(join(fixture, file), readFileSync(join(process.cwd(), 'dsh', file)));
  }
  writeFileSync(join(fixture, 'lib', 'index.js'), 'export function apply() {}');
  if (missing) rmSync(join(fixture, missing));
  const module = new URL('../../src/services/integrations/DeepSeekHarnessInstaller.ts', import.meta.url).href;
  const result = spawnSync(process.execPath, ['--eval',
    `const { installDeepSeekHarness, uninstallDeepSeekHarness } = await import(${JSON.stringify(module)});\n` +
    'const { readFileSync } = await import("node:fs");\n' +
    'const config = () => JSON.parse(readFileSync(process.env.CLAUDE_MEM_TRANSCRIPTS_CONFIG_PATH, "utf8"));\n' + script,
  ], {
    cwd: checkout, encoding: 'utf8', timeout: 15_000,
    env: { ...process.env, CLAUDE_CONFIG_DIR: join(dir, 'claude'), CLAUDE_MEM_DATA_DIR: join(dir, 'data'), CLAUDE_MEM_TRANSCRIPTS_ENABLED: 'true' },
  });
  if (result.status !== 0) throw new Error(result.stderr || String(result.error));
  const output = result.stdout.split('\n').find(line => line.startsWith('DSH_RESULT='));
  if (!output) throw new Error('Isolated DSH test produced no result: ' + result.stdout);
  return JSON.parse(output.slice('DSH_RESULT='.length));
}

describe('first-party harness installers', () => {
  it('accepts the DeepSeek Harness alias', () => {
    expect(canonicalIntegrationId('deepseek-harness')).toBe('dsh');
  });

  it('refreshes the complete marketplace license pair without changing an unrelated file', () => {
    const target = join(dir, 'marketplace');
    mkdirSync(target);
    writeFileSync(join(target, 'LICENSE'), 'old license');
    writeFileSync(join(target, 'NOTICE'), 'old notice');
    writeFileSync(join(target, 'personal-note.txt'), 'keep');
    replaceOwnedFiles(target, readProjectAttribution(process.cwd()));
    replaceOwnedFiles(target, readProjectAttribution(process.cwd()));
    expect(readFileSync(join(target, 'LICENSE'))).toEqual(readFileSync('LICENSE'));
    expect(readFileSync(join(target, 'NOTICE'))).toEqual(readFileSync('NOTICE'));
    expect(readFileSync(join(target, 'personal-note.txt'), 'utf8')).toBe('keep');
  });

  it('refuses a missing marketplace notice before changing either old license file', () => {
    const source = join(dir, 'package-source');
    const target = join(dir, 'marketplace');
    mkdirSync(source); mkdirSync(target);
    writeFileSync(join(source, 'LICENSE'), readFileSync('LICENSE'));
    writeFileSync(join(target, 'LICENSE'), 'old license');
    writeFileSync(join(target, 'NOTICE'), 'old notice');
    expect(() => replaceOwnedFiles(target, readProjectAttribution(source))).toThrow();
    expect(readFileSync(join(target, 'LICENSE'), 'utf8')).toBe('old license');
    expect(readFileSync(join(target, 'NOTICE'), 'utf8')).toBe('old notice');
  });

  it('adds DSH capture once at the configured path and preserves unrelated watches', () => {
    writeConfig({ version: 1, watches: [{ name: 'other', path: '/other', schema: 'custom' }], schemas: { custom: { name: 'custom', events: [] } } });
    installDshTranscriptWatch(join(process.cwd(), 'dsh'));
    installDshTranscriptWatch(join(process.cwd(), 'dsh'));
    const config = readConfig();
    expect(config.watches).toHaveLength(2);
    expect(config.watches[1]).toMatchObject({ name: 'dsh', path: join(dir, 'dsh-home', 'sessions'), schema: 'dsh', startAtEnd: true });
    expect(config.schemas.custom).toEqual({ name: 'custom', events: [] });
    expect(config.schemas.dsh.events.length).toBeGreaterThan(0);
    uninstallDshTranscriptWatch();
    expect(readConfig().watches).toEqual([{ name: 'other', path: '/other', schema: 'custom' }]);
  });

  it('leaves a user-managed DSH watch authoritative during install and uninstall', () => {
    const watches = [{ name: 'my-harness', path: '/custom', schema: 'dsh', startAtEnd: false }];
    writeConfig({ version: 1, watches });
    installDshTranscriptWatch(join(process.cwd(), 'dsh'));
    expect(readConfig().watches).toEqual(watches);
    uninstallDshTranscriptWatch();
    expect(readConfig().watches).toEqual(watches);
  });

  it('fails before replacing malformed configuration', () => {
    mkdirSync(join(dir, 'custom'), { recursive: true });
    const original = '{broken JSON';
    writeFileSync(dshWatchConfigPath(), original);
    expect(() => installDshTranscriptWatch(join(process.cwd(), 'dsh'))).toThrow();
    expect(readFileSync(dshWatchConfigPath(), 'utf8')).toBe(original);
  });

  it.skipIf(process.platform === 'win32')('refuses a missing DSH notice before native add or ownership/config writes', () => {
    fakeDsh();
    const original = { version: 1, watches: [{ name: 'other', path: '/other', schema: 'custom' }] };
    writeConfig(original);
    const result = runIsolatedDsh(`
      const installed = await installDeepSeekHarness('review');
      console.log('DSH_RESULT=' + JSON.stringify({ installed }));
    `, 'NOTICE');
    expect(result.installed).toBe(1);
    expect(readConfig()).toEqual(original);
    expect(existsSync(process.env.DSH_TEST_LOG!)).toBe(false);
    expect(existsSync(join(dir, 'data', 'integrations', 'dsh.json'))).toBe(false);
  });

  it('keeps complete DSH project attribution and all bundled license texts in the local package', () => {
    const license = readFileSync('dsh/LICENSE', 'utf8');
    const notice = readFileSync('dsh/NOTICE', 'utf8');
    expect(license.startsWith(readFileSync('LICENSE', 'utf8'))).toBe(true);
    expect(license).toContain('Copyright 2026 Bleed00');
    expect(notice).toContain(readFileSync('NOTICE', 'utf8'));
    expect(notice).toContain('Derived from Bleed00/dsh-claude-mem');
    expect(readFileSync('dsh/THIRD-PARTY-LICENSES.txt', 'utf8')).toContain('Redistribution and use in source and binary forms');
    expect(createHash('sha256').update(readFileSync('dsh/THIRD-PARTY-LICENSES.txt')).digest('hex')).toBe('5a850b89b19926b4a19200f2caecd17acca490de05274b6496c39f10edac12a7');
    const files = JSON.parse(readFileSync('dsh/package.json', 'utf8')).files;
    expect(files).toEqual(expect.arrayContaining(['LICENSE', 'NOTICE', 'THIRD-PARTY-LICENSES.txt']));
  });

  it.skipIf(process.platform === 'win32')('uses the requested DSH profile for native add/remove and preserves unrelated watches', async () => {
    fakeDsh();
    const other = { name: 'other', path: '/other', schema: 'custom' };
    writeConfig({ version: 1, watches: [other], schemas: { custom: { name: 'custom', events: [] } } });
    const result = runIsolatedDsh(`
      const installed = await installDeepSeekHarness('review');
      const watches = config().watches;
      const removed = await uninstallDeepSeekHarness();
      console.log('DSH_RESULT=' + JSON.stringify({ installed, watches, removed }));
    `);
    expect(result.installed).toBe(0);
    expect(result.watches).toHaveLength(2);
    expect(result.removed).toBe(0);
    expect(readConfig().watches).toEqual([other]);
    const calls = readFileSync(process.env.DSH_TEST_LOG!, 'utf8').trim().split('\n').map(line => JSON.parse(line));
    expect(calls[0].slice(0,4)).toEqual(['plugin','--profile','review','add']);
    expect(calls[0][4]).toBe('--workspace-root');
    expect(calls[0][5]).toContain('dsh');
    expect(calls[1]).toEqual(['plugin','--profile','review','remove','--workspace-root','@claude-mem/dsh']);
  });

  it.skipIf(process.platform === 'win32')('does not add a watch on CLI failure or run invalid profiles', async () => {
    fakeDsh(); process.env.DSH_TEST_FAIL = '1';
    const original = { version: 1, watches: [] };
    writeConfig(original);
    const result = runIsolatedDsh(`
      const installed = await installDeepSeekHarness('review');
      const invalid = await installDeepSeekHarness('invalid;profile');
      console.log('DSH_RESULT=' + JSON.stringify({ installed, invalid }));
    `);
    expect(result.installed).toBe(1);
    expect(readConfig()).toEqual(original);
    expect(result.invalid).toBe(1);
    expect(readFileSync(process.env.DSH_TEST_LOG!, 'utf8').trim().split('\n')).toHaveLength(1);
  });

  it.skipIf(process.platform === 'win32')('keeps the DSH record while dsh is missing or refuses, then removes every profile once dsh works again', async () => {
    fakeDsh();
    const pathWithDsh = process.env.PATH;
    writeConfig({ version: 1, watches: [] });
    const marker = join(dir, 'data', 'integrations', 'dsh.json');
    const uninstall = `console.log('DSH_RESULT=' + JSON.stringify(await uninstallDeepSeekHarness()));`;
    expect(runIsolatedDsh(`
      const results = [await installDeepSeekHarness('review'), await installDeepSeekHarness('web')];
      console.log('DSH_RESULT=' + JSON.stringify(results));
    `)).toEqual([0, 0]);
    const record = readFileSync(marker, 'utf8');
    const removals = () => readFileSync(process.env.DSH_TEST_LOG!, 'utf8').trim().split('\n')
      .map(line => JSON.parse(line)).filter(call => call[3] === 'remove').map(call => call[2]);

    process.env.PATH = join(dir, 'no-dsh-on-this-path');
    expect(runIsolatedDsh(uninstall)).toBe(1);
    expect(readFileSync(marker, 'utf8')).toBe(record);
    expect(readConfig().watches).toHaveLength(1);
    expect(removals()).toEqual([]);

    process.env.PATH = pathWithDsh;
    process.env.DSH_TEST_FAIL = '1';
    expect(runIsolatedDsh(uninstall)).toBe(1);
    expect(readFileSync(marker, 'utf8')).toBe(record);
    expect(readConfig().watches).toHaveLength(1);

    delete process.env.DSH_TEST_FAIL;
    const removalsBeforeRetry = removals().length;
    expect(runIsolatedDsh(uninstall)).toBe(0);
    expect(removals().slice(removalsBeforeRetry)).toEqual(['review', 'web']);
    expect(existsSync(marker)).toBe(false);
    expect(readConfig().watches).toEqual([]);
  });
});
