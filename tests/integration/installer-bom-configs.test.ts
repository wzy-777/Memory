import { afterEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { deregisterOpenCodePluginFromConfig, registerOpenCodePluginInConfig } from '../../src/services/integrations/OpenCodeInstaller.js';
import { configureKimiMcp, uninstallKimiHooks } from '../../src/services/integrations/KimiHooksInstaller.js';

// Host configs saved by Windows editors (PowerShell 5.1 "UTF8", Notepad) start
// with a UTF-8 BOM. Like other host installers, these must
// read them instead of failing with "Unrecognized token".
const BOM = '﻿';
const env = { OPENCODE_CONFIG_DIR: process.env.OPENCODE_CONFIG_DIR, KIMI_CODE_HOME: process.env.KIMI_CODE_HOME };
const roots: string[] = [];
afterEach(() => {
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
const scratch = () => { const root = realpathSync(mkdtempSync(join(tmpdir(), 'cmem-bom-'))); roots.push(root); return root; };

describe('installers read BOM-prefixed host configs', () => {
  it('OpenCode: registers and deregisters in a BOM-prefixed opencode.json, keeping other servers', () => {
    const dir = scratch();
    process.env.OPENCODE_CONFIG_DIR = dir;
    writeFileSync(join(dir, 'opencode.json'), BOM + JSON.stringify({ mcp: { context7: { enabled: true } } }));
    expect(registerOpenCodePluginInConfig()).toBe(0);
    expect(JSON.parse(readFileSync(join(dir, 'opencode.json'), 'utf-8')).mcp.context7).toEqual({ enabled: true });

    writeFileSync(join(dir, 'opencode.json'), BOM + readFileSync(join(dir, 'opencode.json'), 'utf-8'));
    expect(deregisterOpenCodePluginFromConfig()).toBe(0);
    expect(JSON.parse(readFileSync(join(dir, 'opencode.json'), 'utf-8')).mcp).toEqual({ context7: { enabled: true } });
  });

  it('Kimi: configures and removes mcp-search in a BOM-prefixed mcp.json', () => {
    const home = scratch();
    process.env.KIMI_CODE_HOME = home;
    writeFileSync(join(home, 'mcp.json'), BOM + JSON.stringify({ mcpServers: { context7: { url: 'https://mcp.context7.com/mcp' } } }));
    expect(configureKimiMcp()).toBe(0);
    expect(JSON.parse(readFileSync(join(home, 'mcp.json'), 'utf-8')).mcpServers['mcp-search']).toBeDefined();

    writeFileSync(join(home, 'mcp.json'), BOM + readFileSync(join(home, 'mcp.json'), 'utf-8'));
    expect(uninstallKimiHooks()).toBe(0);
    const mcp = JSON.parse(readFileSync(join(home, 'mcp.json'), 'utf-8'));
    expect(mcp.mcpServers['mcp-search']).toBeUndefined();
    expect(mcp.mcpServers.context7).toBeDefined();
  });

});
