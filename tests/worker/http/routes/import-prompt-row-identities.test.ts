import { expect, it } from 'bun:test';
import express from 'express';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { SessionStore } from '../../../../src/services/sqlite/SessionStore.js';
import { SessionSearch } from '../../../../src/services/sqlite/SessionSearch.js';
import { DataRoutes } from '../../../../src/services/worker/http/routes/DataRoutes.js';
import { SearchRoutes } from '../../../../src/services/worker/http/routes/SearchRoutes.js';
import { SearchManager } from '../../../../src/services/worker/SearchManager.js';
import { FormattingService } from '../../../../src/services/worker/FormattingService.js';
import { TimelineService } from '../../../../src/services/worker/TimelineService.js';

async function serve(store: SessionStore, search = false) {
  const app = express();
  app.use(express.json());
  const facade = { getSessionStore: () => store } as never;
  new DataRoutes({} as never, facade, {} as never, {} as never, {} as never, Date.now()).setupRoutes(app);
  if (search) new SearchRoutes(new SearchManager(new SessionSearch(store.db), store, null,
    new FormattingService(), new TimelineService())).setupRoutes(app);
  const listener = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => listener.once('listening', resolve));
  const port = (listener.address() as { port: number }).port;
  return { port, url: `http://127.0.0.1:${port}`, close: () => new Promise<void>(resolve => {
    listener.closeAllConnections(); listener.close(() => resolve());
  }) };
}

it('keeps distinct native receipts with identical preview, timestamp and turn number', () => {
  const source = new SessionStore(':memory:');
  const target = new SessionStore(':memory:');
  try {
    const sid = source.createSDKSession('native-session', 'prompt-project', 'Opening');
    const hash = createHash('sha256').update('Same preview').digest('hex');
    const ids = ['first-receipt', 'second-receipt'].map(key =>
      source.saveUserPrompt('native-session', 1, 'Same preview', sid, key, hash, 1000));
    target.importSdkSession(source.getSdkSessionsBySessionIds([], ids)[0]);
    const prompts = source.getUserPromptsByIds(ids);
    for (const row of prompts) expect(target.importUserPrompt(row).imported).toBe(true);
    for (const row of prompts) expect(target.importUserPrompt(row).imported).toBe(false);
    expect(target.db.query('SELECT native_prompt_id FROM user_prompts ORDER BY native_prompt_id').all()).toEqual([
      { native_prompt_id: 'first-receipt' }, { native_prompt_id: 'second-receipt' },
    ]);
  } finally { source.close(); target.close(); }
});

function importPair(seed: (target: SessionStore, sid: number) => number) {
  const target = new SessionStore(':memory:');
  const sid = target.createSDKSession('receipt-session', 'prompt-project', 'Opening');
  const existingId = seed(target, sid);
  const [stored] = target.getUserPromptsByIds([existingId]);
  return { target, stored, existingId };
}

it('skips a known native receipt even when its time or text differs, instead of failing the import', () => {
  const { target, stored, existingId } = importPair((store, sid) =>
    store.saveUserPrompt('receipt-session', 1, 'Captured here', sid, 'receipt-x', 'hash-x', 1));
  try {
    // The same native prompt captured on another device: a different time and a redacted text.
    expect(target.importUserPrompt({ ...stored, created_at_epoch: 2, prompt_text: 'Captured there' }))
      .toEqual({ imported: false, id: existingId });
    expect(target.db.query('SELECT COUNT(*) AS n FROM user_prompts').get()).toEqual({ n: 1 });
  } finally { target.close(); }
});

it('skips an export taken before receipts when the matching row has gained one since', () => {
  const { target, stored, existingId } = importPair((store, sid) =>
    store.saveUserPrompt('receipt-session', 1, 'Same ask', sid, 'receipt-y', 'hash-y', 5));
  try {
    expect(target.importUserPrompt({ ...stored, native_prompt_id: null, native_prompt_hash: null }))
      .toEqual({ imported: false, id: existingId });
    expect(target.db.query('SELECT COUNT(*) AS n FROM user_prompts').get()).toEqual({ n: 1 });
  } finally { target.close(); }
});
