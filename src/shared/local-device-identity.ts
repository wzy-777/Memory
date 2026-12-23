import { randomUUID } from 'node:crypto';
import type { Database } from 'bun:sqlite';

/**
 * A stable local writer identity for shared work records. Kept in the local
 * database so records written before or after a restart share one origin.
 * Default settings are accepted for callers that still pass them; only the
 * database-pinned identity and a caller-provided fallback are used.
 */
export function ensureLocalDeviceIdentity(db: Database, _settingsPath?: string, configuredId = ''): string {
  const tableExists = Boolean(db.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'local_work_view_identity'").get());
  const pinned = tableExists
    ? (db.query('SELECT device_id FROM local_work_view_identity WHERE singleton=1').get() as { device_id: string } | null)?.device_id
    : undefined;
  if (pinned) return pinned;
  const value = configuredId.trim() || randomUUID();
  db.exec('CREATE TABLE IF NOT EXISTS local_work_view_identity (singleton INTEGER PRIMARY KEY CHECK(singleton=1), device_id TEXT NOT NULL)');
  db.query('INSERT OR REPLACE INTO local_work_view_identity(singleton,device_id) VALUES(1,?)').run(value);
  return value;
}
