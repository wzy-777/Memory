import { afterEach, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { MemoryFeedInvalidation } from '../../../../src/services/worker/MemoryFeedInvalidation.js';
import { emitContextInvalidation } from '../../../../src/shared/context-invalidation.js';
import { SessionStore } from '../../../../src/services/sqlite/SessionStore.js';

const bridges: MemoryFeedInvalidation[] = [];
const databases: Database[] = [];
afterEach(() => {
  for (const bridge of bridges.splice(0)) bridge.close();
  for (const database of databases.splice(0)) database.close();
});
const tick = () => new Promise(resolve => setTimeout(resolve, 15));
function bridgeFor(broadcast: (event: Record<string, unknown>) => void) {
  const bridge = new MemoryFeedInvalidation({ broadcast }, 1);
  bridges.push(bridge);
  bridge.start();
  return bridge;
}

describe('committed memory feed invalidation', () => {
  it('coalesces known content kinds and projects without changing global listeners on restart', async () => {
    const events: Record<string, unknown>[] = [];
    const bridge = bridgeFor(event => events.push(event));
    bridge.start();
    emitContextInvalidation({ projects: ['beta'] }, 'storeObservations');
    emitContextInvalidation({ projects: ['alpha', 'beta'] }, 'storeSummary');
    emitContextInvalidation({ projects: ['alpha'] }, 'native-prompt', 'additive', { kinds: ['prompt'] });
    await tick();
    expect(events).toEqual([{ type: 'data_changed', kinds: ['observation', 'prompt', 'summary'], projects: ['alpha', 'beta'] }]);
  });

  it('does not turn health, settings, or work-state-only writes into memory refreshes', async () => {
    const events: Record<string, unknown>[] = [];
    bridgeFor(event => events.push(event));
    for (const reason of ['settings', 'sync-health', 'observer-health', 'unrelated', 'constructor']) emitContextInvalidation('all', reason);
    emitContextInvalidation('all', 'SyncApply.applyOps', 'additive', { kinds: ['work_state'], workStateLists: ['tasks'] });
    emitContextInvalidation('all', 'SyncApply.replaySetAsideWorkState');
    emitContextInvalidation('all', 'appendWorkStateEntry', 'additive', { kinds: ['work_state'] });
    await tick();
    expect(events).toEqual([]);
  });

  it('widens mutations, unknown remote recovery, and project moves to an authoritative refresh', async () => {
    const events: Record<string, unknown>[] = [];
    bridgeFor(event => events.push(event));
    emitContextInvalidation({ projects: ['old'] }, 'SyncApply.applyOps', 'removal', { kinds: ['mutation'] });
    emitContextInvalidation('all', 'SyncApply.applyOps');
    emitContextInvalidation('all', 'worktree-adoption');
    await tick();
    expect(events).toEqual([{ type: 'data_changed' }]);
  });

  it('refreshes the deleted row kind, and all kinds after session deletion or bulk import', async () => {
    const events: Record<string, unknown>[] = [];
    bridgeFor(event => events.push(event));
    emitContextInvalidation('all', 'delete-observation', 'removal');
    await tick();
    expect(events.shift()).toEqual({ type: 'data_changed', kinds: ['observation'] });
    emitContextInvalidation('all', 'delete-session', 'removal');
    emitContextInvalidation('all', 'project-merge', 'removal');
    emitContextInvalidation('all', 'import', 'removal');
    await tick();
    expect(events).toEqual([{ type: 'data_changed' }]);
  });

  it('bounds the merged project set and clears pending work on shutdown', async () => {
    const events: Record<string, unknown>[] = [];
    const bridge = bridgeFor(event => events.push(event));
    emitContextInvalidation({ projects: Array.from({ length: 140 }, (_, index) => `project-${index}`) }, 'storeSummary');
    await tick();
    expect(events).toEqual([{ type: 'data_changed', kinds: ['summary'] }]);
    emitContextInvalidation('all', 'storeObservations');
    bridge.close();
    bridge.start();
    emitContextInvalidation('all', 'storeSummary');
    await tick();
    expect(events).toHaveLength(1);
  });

  it('keeps committed writes successful even when the viewer broadcaster fails', async () => {
    bridgeFor(() => { throw new Error('fixture broadcaster unavailable'); });
    expect(() => emitContextInvalidation('all', 'storeObservations')).not.toThrow();
    await tick();
  });


});
