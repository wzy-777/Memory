// Run through installed.py. It supplies a new test home and two isolated data folders.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const home = process.env.HOME;
const primary = join(home, 'first');
const second = join(home, 'second');
assert.equal(process.env.CLAUDE_MEM_DATA_DIR, primary);
assert.equal(readFileSync(join(home, '.review-test'), 'utf8'), 'disposable');
const path = (root) => join(root, 'claude-mem.db');
const save = (file, value) => writeFileSync(file, JSON.stringify(value), { mode: 0o600 });

// No application module may resolve paths before the isolated environment is checked.
globalThis.fetch = () => {
  throw Error('Unexpected external request');
};
const { SessionStore } = await import('../../../src/services/sqlite/SessionStore.ts');
const { ensureLocalDeviceIdentity } = await import('../../../src/shared/local-device-identity.ts');

const title = 'Use plum for the fictional observatory';
function add(db, i, latest = false) {
  const at = +new Date(2026, 0, 1 + Math.floor(i / 4), 12, i % 4);
  const stamp = new Date(at).toISOString();
  const sid = 'CANARY-session-' + i,
    mid = 'CANARY-memory-' + i;
  const type = latest
    ? 'decision'
    : ['feature', 'feature', 'feature', 'feature', 'discovery', 'decision', 'bugfix', 'change', 'refactor'][i % 9];
  const { lastInsertRowid } = db
    .prepare(
      `INSERT INTO sdk_sessions
    (content_session_id,memory_session_id,project,cwd,started_at,started_at_epoch,status,platform_source)
    VALUES (?,?,'CANARY-project','/projects/CANARY-directory',?,?,'active',?)`,
    )
    .run(sid, mid, stamp, at, 'codex');
  db.prepare(
    `INSERT INTO user_prompts
    (session_db_id,content_session_id,prompt_number,prompt_text,created_at,created_at_epoch)
    VALUES (?,?,1,'CANARY-prompt',?,?)`,
  ).run(lastInsertRowid, sid, stamp, at);
  db.prepare(
    `INSERT INTO observations
    (memory_session_id,project,type,title,facts,narrative,concepts,files_read,files_modified,
     prompt_number,discovery_tokens,created_at,created_at_epoch)
    VALUES (?,'CANARY-project',?,?,'[]','CANARY-narrative','[]','[]','[]',1,0,?,?)`,
  ).run(mid, type, latest ? title : 'CANARY-title-' + i, stamp, at + 1);
}

function seed() {
  mkdirSync(primary);
  mkdirSync(second);
  const old = new SessionStore(path(primary), { syncOpsEnabled: false });
  try {
    old.db.transaction(() => {
      for (let i = 0; i < 239; i++) add(old.db, i);
      // Reproduce an upgrade over local history. Run the actual v47 launch migration on reopen.
      old.db.run('DELETE FROM schema_versions WHERE version IN (47,48)');
    })();
  } finally {
    old.close();
  }
  const store = new SessionStore(path(primary));
  try {
    ensureLocalDeviceIdentity(store.db);
    save(join(primary, 'setup-state.json'), {
      status: 'complete',
      choice: { branch: 'home', memoryBilling: 'existing', chosenAt: '2026-01-01T00:00:00Z' },
      installer: { stage: 'home-ready' },
      checkout: null,
    });
    add(store.db, 239, true);
  } finally {
    store.close();
  }
}

if (import.meta.main) {
  if (process.argv[2] === 'seed') seed();
  else throw Error('Use installed.py to run the test');
}
