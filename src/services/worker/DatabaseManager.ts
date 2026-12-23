
import { Database } from 'bun:sqlite';
import { SessionStore } from '../sqlite/SessionStore.js';
import { SessionSearch } from '../sqlite/SessionSearch.js';
import { openGuardedSqliteDatabase } from '../sqlite/connection.js';
import { createMeaningSearchIndex, type MeaningSearchIndex } from '../vector/VectorIndexer.js';
import { BackupManager, type BackupSettingKeys } from '../backup/BackupManager.js';
import { SettingsDefaultsManager, type SettingsDefaults } from '../../shared/SettingsDefaultsManager.js';
import { USER_SETTINGS_PATH, DB_PATH, DATA_DIR, ensurePrivateDir } from '../../shared/paths.js';
import { MediaStore } from '../media/store.js';
import { MediaError } from '../../shared/media-contract.js';
import { ensureLocalDeviceIdentity } from '../../shared/local-device-identity.js';
import { logger } from '../../utils/logger.js';
import { purgeLinkedToolUses } from '../sqlite/tool-uses.js';
import { parseRetentionDays } from '../../shared/retention-days.js';
import type { DBSession } from '../worker-types.js';

export class DatabaseManager {
  private db: Database | null = null;
  private sessionStore: SessionStore | null = null;
  private sessionSearch: SessionSearch | null = null;
  private meaningSearch: MeaningSearchIndex | null = null;
  private backupManager: BackupManager | null = null;
  private mediaStore: MediaStore | null = null;
  private mediaCleanupTimer: ReturnType<typeof setInterval> | null = null;

  private rawSearchEnabled = false;
  private searchIndexAbort = new AbortController();

  async initializeSearchIndexes(): Promise<void> {
    const signal = this.searchIndexAbort.signal;
    await Promise.all([
      this.sessionSearch?.configureToolUseIndex(this.rawSearchEnabled, signal),
      this.sessionSearch?.initializeMemorySubstringIndexes(signal),
    ]);
  }

  async initialize(startupBackups?: Readonly<Pick<SettingsDefaults, keyof BackupSettingKeys | 'CLAUDE_MEM_BACKUP_ENABLED'>>): Promise<void> {
    // The runtime hands this manager an already-open database, so the SessionStore and SessionSearch
    // constructors never take their path-based branch here. Tighten the directory that is about to
    // hold the database, its WAL files and the settings before anything opens it.
    ensurePrivateDir(DATA_DIR);
    // Guard before pragmas: journal_mode = WAL persistently rewrites the file,
    // so a database whose schema is newer than this binary's chain must be
    // refused before the shared open touches it (#3609 step 2).
    this.db = openGuardedSqliteDatabase(DB_PATH);

    const settings = SettingsDefaultsManager.loadFromFile(USER_SETTINGS_PATH);
    this.rawSearchEnabled = settings.CLAUDE_MEM_TOOL_USES_SEARCH_ENABLED === 'true';

    this.sessionStore = new SessionStore(this.db, {
      onSearchDocumentSaved: () => this.meaningSearch?.indexer.noteDocumentsChanged(),
    });
    this.sessionStore.setLocalSyncDeviceId(ensureLocalDeviceIdentity(this.db));
    this.sessionSearch = new SessionSearch(this.db);
    this.mediaStore = new MediaStore(this.db, DATA_DIR);
    const reconcileMedia = () => {
      // Cleanup rows stay durable on failure and are retried next interval.
      // Only the bounded code is logged: storage errors can contain paths.
      try { this.mediaStore?.reconcile(); }
      catch (error) {
        logger.warn('DB', 'Media cleanup remains pending', {
          code: error instanceof MediaError ? error.code : 'storage_unavailable',
        });
      }
    };
    reconcileMedia();
    this.mediaCleanupTimer = setInterval(reconcileMedia, 30_000);
    this.mediaCleanupTimer.unref?.();

    purgeLinkedToolUses(this.db, parseRetentionDays(settings.CLAUDE_MEM_TOOL_USES_RETENTION_DAYS));

    // Automatic local snapshots are opt-in. Disabled installs get null so the
    // lifecycle `getBackupManager()?.start()` call is a free no-op.
    const backupSettings = startupBackups ?? settings;
    if (backupSettings.CLAUDE_MEM_BACKUP_ENABLED === 'true') {
      this.backupManager = new BackupManager(backupSettings);
    }

    this.meaningSearch = createMeaningSearchIndex(this.db, settings.CLAUDE_MEM_SEARCH_BY_MEANING, undefined, settings, DATA_DIR);
    logger.info('DB', 'Database initialized (shared connection)');
  }

  async close(): Promise<void> {
    await this.stopMeaningSearch();
    // Stop any index build in flight, then arm a fresh signal: a busy init
    // retry (db-init-retry.ts) calls initialize() again on this manager.
    this.searchIndexAbort.abort();
    this.searchIndexAbort = new AbortController();
    if (this.mediaCleanupTimer) clearInterval(this.mediaCleanupTimer);
    this.mediaCleanupTimer = null;
    this.mediaStore = null;

    await this.backupManager?.stop();
    this.backupManager = null;

    // The store prepares hot-path statements on this shared connection. Bun
    // keeps the connection and the database file alive until they are
    // finalized, so drain the cache before the close below.
    this.sessionStore?.finalizeCachedStatements();
    this.sessionStore = null;
    this.sessionSearch = null;

    if (this.db) {
      this.db.close();
      this.db = null;
    }
    logger.info('DB', 'Database closed');
  }

  getSessionStore(): SessionStore {
    if (!this.sessionStore) {
      throw new Error('Database not initialized');
    }
    return this.sessionStore;
  }

  getMediaStore(): MediaStore {
    if (!this.mediaStore) throw new Error('Database not initialized');
    return this.mediaStore;
  }

  getSessionSearch(): SessionSearch {
    if (!this.sessionSearch) {
      throw new Error('Database not initialized');
    }
    return this.sessionSearch;
  }

  getMeaningSearch(): MeaningSearchIndex | null {
    return this.meaningSearch;
  }

  async stopMeaningSearch(): Promise<void> {
    const search = this.meaningSearch;
    this.meaningSearch = null;
    if (!search) return;
    const stopped = search.indexer.stop();
    try {
      await search.embeddings.dispose();
    } catch (error) {
      logger.error('SEARCH', 'Could not terminate the embedding host', {}, error as Error);
    } finally {
      await stopped;
    }
  }

  getBackupManager(): BackupManager | null {
    return this.backupManager;
  }

  getConnection(): Database {
    if (!this.db) {
      throw new Error('Database not initialized');
    }
    return this.db;
  }

  getSessionById(sessionDbId: number): {
    id: number;
    content_session_id: string;
    memory_session_id: string | null;
    project: string;
    platform_source: string;
    user_prompt: string;
    custom_title: string | null;
    status: string;
    observed_model: string | null;
    observed_billing: string | null;
  } {
    const session = this.getSessionStore().getSessionById(sessionDbId);
    if (!session) {
      throw new Error(`Session ${sessionDbId} not found`);
    }
    return session;
  }

}
