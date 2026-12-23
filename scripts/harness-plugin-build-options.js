import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SOURCE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export function preflightDshAttribution(root = SOURCE_ROOT) {
  const projectLicense = readFileSync(join(root, 'LICENSE'));
  const projectNotice = readFileSync(join(root, 'NOTICE'));
  const dshLicense = readFileSync(join(root, 'dsh', 'LICENSE'));
  const dshNotice = readFileSync(join(root, 'dsh', 'NOTICE'));
  readFileSync(join(root, 'dsh', 'THIRD-PARTY-LICENSES.txt'));
  if (!dshLicense.subarray(0, projectLicense.length).equals(projectLicense) || !dshNotice.includes(projectNotice)) {
    throw new Error('DSH must carry the complete current project LICENSE and NOTICE.');
  }
}

export const DSH_PLUGIN_BUILD_OPTIONS = {
  entryPoints: ['src/integrations/dsh-plugin/index.ts'],
  bundle: true, platform: 'node', target: 'node20', format: 'esm',
  minify: true, logLevel: 'error',
  banner: { js: 'import { createRequire as __cmCreateRequire } from "node:module"; const require = __cmCreateRequire(import.meta.url);' },
};
