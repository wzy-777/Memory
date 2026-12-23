import type { PlatformAdapter } from '../types.js';
import { atomcodeAdapter } from './atomcode.js';
import { claudeCodeAdapter } from './claude-code.js';
import { codexAdapter } from './codex.js';
import { devinAdapter } from './devin.js';
import { geminiAdapter } from './gemini.js';
import { kimiAdapter } from './kimi.js';
import { kiroAdapter } from './kiro.js';
import { mcodeAdapter } from './mcode.js';
import { museCodeAdapter } from './muse-code.js';
import { rawAdapter } from './raw.js';
import { zcodeAdapter } from './zcode.js';

export function getPlatformAdapter(platform: string): PlatformAdapter {
  switch (platform) {
    case 'claude':
    case 'claude-code': return claudeCodeAdapter;
    case 'codex': return codexAdapter;
    case 'devin': return devinAdapter;
    case 'gemini': return geminiAdapter;
    case 'kimi': return kimiAdapter;
    case 'kiro': return kiroAdapter;
    case 'mcode': return mcodeAdapter;
    case 'muse-code': return museCodeAdapter;
    case 'zcode': return zcodeAdapter;
    case 'atomcode': return atomcodeAdapter;
    case 'raw': return rawAdapter;
    default: return rawAdapter;
  }
}

export { atomcodeAdapter, claudeCodeAdapter, codexAdapter, devinAdapter, kimiAdapter, kiroAdapter, mcodeAdapter, museCodeAdapter, rawAdapter, zcodeAdapter };
