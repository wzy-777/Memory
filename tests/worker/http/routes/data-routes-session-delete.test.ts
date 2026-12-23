import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { Database } from 'bun:sqlite';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Request, Response } from 'express';
import { SessionStore } from '../../../../src/services/sqlite/SessionStore.js';
import { DataRoutes } from '../../../../src/services/worker/http/routes/DataRoutes.js';
import { resolveDeliverableBucketDir } from '../../../../src/shared/deliverables.js';
import { useTempHookSpoolDataDir } from '../../../helpers/temp-hook-spool.js';
import { removeTempDir } from '../../../helpers/temp-dir.js';

function seedSession(db: Database, contentSessionId: string, memorySessionId: string, project: string, platformSource = 'claude') {
  db.prepare(`
    INSERT INTO sdk_sessions
      (content_session_id, memory_session_id, project, platform_source, started_at, started_at_epoch, status)
    VALUES (?, ?, ?, ?, '2026-07-20T00:00:00.000Z', 1752969600000, 'completed')
  `).run(contentSessionId, memorySessionId, project, platformSource);
  const sessionDbId = (db.prepare(
    `SELECT id FROM sdk_sessions WHERE content_session_id = ? AND platform_source = ?`
  ).get(contentSessionId, platformSource) as { id: number }).id;
  db.prepare(`
    INSERT INTO observations (memory_session_id, project, type, title, created_at, created_at_epoch)
    VALUES (?, ?, 'discovery', 'obs', '2026-07-20T00:00:00.000Z', 1752969600000)
  `).run(memorySessionId, project);
  db.prepare(`
    INSERT INTO session_summaries (memory_session_id, project, request, created_at, created_at_epoch)
    VALUES (?, ?, 'req', '2026-07-20T00:00:00.000Z', 1752969600000)
  `).run(memorySessionId, project);
  db.prepare(`
    INSERT INTO user_prompts (session_db_id, content_session_id, prompt_number, prompt_text, created_at, created_at_epoch)
    VALUES (?, ?, 1, 'prompt', '2026-07-20T00:00:00.000Z', 1752969600000)
  `).run(sessionDbId, contentSessionId);
  db.prepare(`
    INSERT INTO tool_uses (tool_use_id, content_session_id, session_db_id, project, platform_source, tool_name, tool_input, created_at, created_at_epoch)
    VALUES (?, ?, ?, ?, ?, 'Bash', '{"command":"cat .env"}', '2026-07-20T00:00:00.000Z', 1752969600000)
  `).run(`tool-${contentSessionId}-${platformSource}`, contentSessionId, sessionDbId, project, platformSource);
  db.prepare(`
    INSERT INTO committed_observation_tool_uses
      (platform_source, content_session_id, tool_use_id, committed_at_epoch_ms)
    VALUES (?, ?, ?, 1752969600000)
  `).run(platformSource, contentSessionId, `tool-${contentSessionId}-${platformSource}`);
  return sessionDbId;
}

const count = (db: Database, table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;

describe('DELETE /api/sessions/:platformSource/:contentSessionId', () => {
  let db: Database;
  let tempDir: string;
  let store: SessionStore;
  let routes: DataRoutes;
  let handlers: Map<string, (req: Request, res: Response) => void>;
  let broadcasts: Array<Record<string, unknown>>;
  let activeSessionIds: Set<number>;

  function setup() {
    broadcasts = [];
    routes = new DataRoutes(
      {} as any,
      { getSessionStore: () => store } as any,
      { getSession: (sessionDbId: number) => (activeSessionIds.has(sessionDbId) ? {} : undefined) } as any,
      { broadcast: (event: Record<string, unknown>) => { broadcasts.push(event); } } as any,
      {} as any,
      Date.now(),
    );
    handlers = new Map();
    routes.setupRoutes({
      get: mock(() => {}),
      post: mock(() => {}),
      delete: mock((path: string, handler: (req: Request, res: Response) => void) => {
        handlers.set(path, handler);
      }),
    } as any);
  }

  function callDelete(platformSource: string, contentSessionId: string, query: Record<string, string> = {}) {
    let status = 200;
    let body: any;
    const response = {
      status(code: number) { status = code; return this; },
      json(value: unknown) { body = value; return this; },
    } as unknown as Response;
    handlers.get('/api/sessions/:platformSource/:contentSessionId')!(
      { params: { platformSource, contentSessionId }, query, path: '/api/sessions', get: () => undefined } as unknown as Request,
      response,
    );
    return { status, body };
  }

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'cmem-session-delete-'));
    db = new Database(':memory:');
    store = new SessionStore(db);
    activeSessionIds = new Set();
  });

  afterEach(async () => {
    db.close();
    Bun.gc(true);
    await removeTempDir(tempDir);
  });

  it('deletes the session, its child rows, tool I/O and deliverables, and tells open tabs', () => {
    seedSession(db, 'content-del', 'memory-del', 'proj-del');
    setup();

    const { status, body } = callDelete('claude', 'content-del');

    expect(status).toBe(200);
    expect(body).toMatchObject({
      success: true,
      platformSource: 'claude',
      contentSessionId: 'content-del',
      deletedCounts: { observations: 1, summaries: 1, prompts: 1, toolUses: 1 },
    });
    for (const table of ['observations', 'session_summaries', 'user_prompts', 'tool_uses', 'committed_observation_tool_uses', 'sdk_sessions']) {
      expect(count(db, table)).toBe(0);
    }
    expect(count(db, 'deleted_memory_sessions')).toBe(1);
    expect(broadcasts).toEqual([{ type: 'session_deleted', platformSource: 'claude', contentSessionId: 'content-del' }]);
  });

  it('identifies a session by platform and content id: the same id under another platform is untouched', () => {
    seedSession(db, 'shared-id', 'memory-claude', 'proj', 'claude');
    seedSession(db, 'shared-id', 'memory-codex', 'proj', 'codex');
    setup();

    const { status, body } = callDelete('codex', 'shared-id');

    expect(status).toBe(200);
    expect(body.deletedCounts).toEqual({ observations: 1, summaries: 1, prompts: 1, toolUses: 1 });
    const left = db.prepare(`SELECT platform_source FROM sdk_sessions`).all() as Array<{ platform_source: string }>;
    expect(left).toEqual([{ platform_source: 'claude' }]);
    expect(count(db, 'observations')).toBe(1);
    expect(count(db, 'tool_uses')).toBe(1);
    expect(count(db, 'committed_observation_tool_uses')).toBe(1);
    expect(() => db.prepare("UPDATE tool_uses SET platform_source = 'codex' WHERE content_session_id = 'shared-id'").run())
      .toThrow('session_deleted');
  });

  it('prevents a delayed transcript replay from recreating a deleted session', () => {
    seedSession(db, 'content-replay', 'memory-replay', 'proj');
    setup();

    expect(callDelete('claude', 'content-replay').status).toBe(200);
    expect(() => store.createSDKSession('content-replay', 'proj', '', undefined, 'claude')).toThrow('session_deleted');
    expect(() => db.prepare(`
      INSERT INTO sdk_sessions (content_session_id, project, platform_source, started_at, started_at_epoch, status)
      VALUES ('content-replay', 'proj', 'claude', '2026-07-20T00:00:00.000Z', 1752969600000, 'active')
    `).run()).toThrow('session_deleted');
    expect(count(db, 'sdk_sessions')).toBe(0);
    expect(count(db, 'deleted_memory_sessions')).toBe(1);
    expect(() => db.prepare(`
      INSERT INTO tool_uses
        (tool_use_id, content_session_id, project, platform_source, tool_name, tool_input, created_at, created_at_epoch)
      VALUES ('late-tool', 'content-replay', 'proj', 'claude', 'Read', '{"secret":"late"}', '2026-07-20T00:00:00.000Z', 1752969600000)
    `).run()).toThrow('session_deleted');
    expect(count(db, 'tool_uses')).toBe(0);
  });

  it('keeps a shared bucket copy when its last recorded session is deleted', () => {
    const dataDir = useTempHookSpoolDataDir();
    try {
      seedSession(db, 'content-file-a', 'memory-file-a', 'proj');
      seedSession(db, 'content-file-b', 'memory-file-b', 'proj');
      const bucketDir = resolveDeliverableBucketDir('proj');
      mkdirSync(bucketDir, { recursive: true });
      const bucketPath = join(bucketDir, 'shared-abcdef12.html');
      writeFileSync(bucketPath, '<h1>shared</h1>');
      for (const contentSessionId of ['content-file-a', 'content-file-b']) {
        store.recordDeliverable({
          project: 'proj', contentSessionId, platformSource: 'claude', title: 'shared.html',
          kind: 'page', sourcePath: '/repo/shared.html', bucketPath, bytes: 15, sha256: 'a'.repeat(64),
          declared: false, occurredAtEpoch: 1,
        });
      }
      setup();

      const firstDelete = callDelete('claude', 'content-file-a');
      expect(firstDelete.status).toBe(200);
      expect(firstDelete.body.deliverableReferencesRemoved).toBe(1);
      expect(count(db, 'deliverables')).toBe(1);
      expect(existsSync(bucketPath)).toBe(true);
      const lastDelete = callDelete('claude', 'content-file-b');
      expect(lastDelete.status).toBe(200);
      expect(lastDelete.body.deliverableReferencesRemoved).toBe(1);
      expect(count(db, 'deliverables')).toBe(0);
      expect(existsSync(bucketPath)).toBe(true);
    } finally {
      dataDir.restore();
    }
  });

  it('refuses with 409 while the session is still active in the worker', () => {
    const sessionDbId = seedSession(db, 'content-live', 'memory-live', 'proj-live');
    activeSessionIds.add(sessionDbId);
    setup();

    const { status } = callDelete('claude', 'content-live');

    expect(status).toBe(409);
    expect(count(db, 'sdk_sessions')).toBe(1);
    expect(count(db, 'observations')).toBe(1);
  });

  it('rolls back every delete when a child delete fails part-way', () => {
    seedSession(db, 'content-fail', 'memory-fail', 'proj-fail');
    setup();
    db.exec(`CREATE TRIGGER fail_prompt_delete BEFORE DELETE ON user_prompts BEGIN SELECT RAISE(ABORT, 'disk full'); END;`);

    const { status } = callDelete('claude', 'content-fail');

    expect(status).toBe(500);
    for (const table of ['observations', 'session_summaries', 'user_prompts', 'tool_uses', 'sdk_sessions']) {
      expect(count(db, table)).toBe(1);
    }
    expect(count(db, 'deleted_content_sessions')).toBe(0);
    expect(count(db, 'deleted_memory_sessions')).toBe(0);
    expect(broadcasts).toEqual([]);
  });

  it('404s for an unknown session and deletes nothing', () => {
    setup();
    const { status } = callDelete('claude', 'missing-session');
    expect(status).toBe(404);
    expect(count(db, 'sdk_sessions')).toBe(0);
  });
});
