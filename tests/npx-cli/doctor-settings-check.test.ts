import { afterEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { settingsFileCheck } from '../../src/npx-cli/commands/doctor.js';

const directories: string[] = [];
afterEach(() => { for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true }); });

function tempSettings(content: string | null): string {
  const directory = mkdtempSync(join(tmpdir(), 'cmem-doctor-settings-'));
  directories.push(directory);
  const path = join(directory, 'settings.json');
  if (content !== null) writeFileSync(path, content);
  return path;
}

describe('settingsFileCheck', () => {
  it('reports a missing settings file as a non-required warning', () => {
    const check = settingsFileCheck(tempSettings(null));
    expect(check.status).toBe('warn');
    expect(check.required).toBe(false);
    expect(check.detail).toContain('not found');
  });

  it('reports valid JSON as ok', () => {
    const check = settingsFileCheck(tempSettings('{}'));
    expect(check.status).toBe('ok');
    expect(check.required).toBe(false);
    expect(check.detail).toContain('valid JSON');
  });

  it('treats a UTF-8 BOM as fine, because the loader strips it', () => {
    const check = settingsFileCheck(tempSettings('\uFEFF{}'));
    expect(check.status).toBe('ok');
    expect(check.detail).toContain('valid JSON');
  });

  it('fails on invalid JSON without changing the exit code', () => {
    const check = settingsFileCheck(tempSettings('{not json'));
    expect(check.status).toBe('fail');
    expect(check.required).toBe(false);
    expect(check.detail).toContain('not valid JSON');
  });

  it('fails on a non-object document without changing the exit code', () => {
    const check = settingsFileCheck(tempSettings('[]'));
    expect(check.status).toBe('fail');
    expect(check.required).toBe(false);
    expect(check.detail).toContain('not a JSON object');
  });
});
