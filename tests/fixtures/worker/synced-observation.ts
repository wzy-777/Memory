import type { SessionStore } from '../../../src/services/sqlite/SessionStore.js';

/** Seed a remote session stub and observation for `memorySessionId`, as Cloud Sync used to leave them. */
export function applySyncedObservation(store: SessionStore, memorySessionId: string, project: string): void {
  const createdAtEpoch = 1751328000000;
  const createdAt = new Date(createdAtEpoch).toISOString();
  store.db.prepare(`
    INSERT INTO sdk_sessions
      (content_session_id, memory_session_id, project, platform_source, user_prompt, started_at, started_at_epoch, status)
    VALUES (?, ?, ?, 'claude', NULL, ?, ?, 'completed')
  `).run(memorySessionId, memorySessionId, project, createdAt, createdAtEpoch);
  store.db.prepare(`
    INSERT INTO observations (
      memory_session_id, project, text, type, title, subtitle, facts, narrative, concepts,
      files_read, files_modified, prompt_number, discovery_tokens, content_hash,
      created_at, created_at_epoch, origin_device_id, origin_local_id, sync_rev
    ) VALUES (?, ?, NULL, 'discovery', 'Synced earlier', NULL, '[]', 'n', '[]', '[]', '[]', 9, 0, 'synced', ?, ?, 'other-device', '11', '1')
  `).run(memorySessionId, project, createdAt, createdAtEpoch);
}
