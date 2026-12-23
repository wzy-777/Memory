import { isMemorySaveRefusalReason, type MemorySaveRefusalReason } from '../../../../shared/memory-save-refusal.ts'
import { SETUP_TOOLS, type SetupTool } from './agent-connections'
// What the funnel screens show. Every screen reads it through props; nothing here is made up.
// The live source fills it from the worker (prompt scan, extraction, setup state); `?source=sample` loads
// setup-sample.ts instead, and only then.
import { choiceLocked, type InstallerStage } from './setup-flow'
import { revealFromSnapshot, type SnapshotWithSetup, type WorkerExtraction } from './setup-reveal'
import { noteFor, searchUrl, toMemoryResults, type MemoryResult, type WorkerSearchResult } from './setup-search'
import { applySseFrame } from '../live/parse-sse-frame'
import type { SetupBranch, SetupEvent, SetupMemoryBilling, SetupScanPhase, SetupStatus, SetupStep } from '../../../../shared/setup-funnel.ts'
import { hasPendingInstallSetup, type SetupInstallSelection, type SetupInstallState } from '../../../../shared/setup-install.ts'

/** Mirrors the worker's SetupScanState (src/services/prompt-import/setup-scan.ts), trimmed to what the screen shows. */
export interface SetupScanAgent {
  id: string; label: string; detected: boolean; prompts: number
  /** Whether the agent can run setup's extraction here (the worker's agent detection); `null` when unknown or not a runner. */
  canRunSetup: boolean | null
  /** Why it cannot, e.g. "Gemini is installed, but this Google account can't use it: ...". */
  cannotRunReason: string | null
}

export type { SetupScanPhase }
export interface SetupScanView {
  agents: SetupScanAgent[]; percent: number; phase: SetupScanPhase; done: boolean; error: string | null
  /** Set only when this page's own request to read or start the scan failed; the worker's scan state never has it. */
  errorKind?: SetupFailureKind
}
/** The owner's newest typed prompts, quoted as typed (SetupScanState.recentPrompts). */
export interface SetupRecentPrompt { agent: string; at: string; text: string }
/** What the installer did with the choice. A failed handoff can be retried from the setup page. */
export interface SetupInstallerView { stage: InstallerStage; error: string | null }
export type SetupExtraction = Pick<WorkerExtraction, 'state' | 'step'>

export type { RevealGoal, RevealRule, RevealSets, RevealWork } from './setup-reveal'
import type { RevealSets } from './setup-reveal'

/**
 * Why something the page asked of the worker failed, as the page words it (plan G17): no answer arrived at all (the
 * worker is down or restarting), the worker answered and refused, or the page itself failed, before or after asking
 * (it is not connected, or it could not read the answer). The one definition; the screens' words are a Record over it.
 */
export type SetupFailureKind = 'unreachable' | 'refused' | 'page'

/** A failed request whose kind is known. `message` keeps the browser's or the worker's own words, for the Details fold. */
export class SetupRequestError extends Error {
  kind: SetupFailureKind
  /** The worker's HTTP status when it answered and refused. */
  status?: number
  noteRefusal?: MemorySaveRefusalReason
  constructor(kind: SetupFailureKind, message: string, status?: number) {
    super(message)
    this.name = 'SetupRequestError'
    this.kind = kind
    this.status = status
  }
}

/** A failure as a screen shows it: plain words chosen by `kind`, and the raw `detail` folded under Details. */
export interface SetupFailure { kind: SetupFailureKind; detail: string; noteRefusal?: MemorySaveRefusalReason }

/**
 * Anything thrown while talking to the worker. Only a request that says so is "unreachable" or "refused"; any other
 * error came from the page itself, so its words never claim that claude-mem answered.
 */
export function toSetupFailure(error: unknown): SetupFailure {
  if (error instanceof SetupRequestError) return { kind: error.kind, detail: error.message, noteRefusal: error.noteRefusal }
  return { kind: 'page', detail: error instanceof Error ? error.message : String(error) }
}

export type { MemoryResult } from './setup-search'

export interface SetupData {
  connectionError: string | null
  /** Whether the connection error got no answer at all or a refusal; null with no error. */
  connectionErrorKind: SetupFailureKind | null
  choice: SetupChoice | null
  /** Undefined until the first state response; null for older/already configured installers. */
  install: SetupInstallState | null | undefined
  scan: SetupScanView
  reveal: RevealSets
  /** `null` until the worker reports a run. Older workers may still report waiting-for-agent. */
  extraction: SetupExtraction | null
  recentPrompts: SetupRecentPrompt[]
  /** `null` until an installer reports. */
  installer: SetupInstallerView | null
  /** Finish Setup tool ids found on this machine; they come pre-ticked. */
  detectedTools: string[]
  /** "What's next?" chips, from the person's own goals and open asks. */
  suggestions: string[]
}

/** The local storage plan explicitly selected in the installer. */
export interface SetupChoice { branch: SetupBranch; memoryBilling: SetupMemoryBilling }

export interface SetupSource {
  readonly kind: 'local' | 'sample'
  subscribe(onData: (data: SetupData) => void): () => void
  /** Explicitly retries a stopped installation; first-use resume never carries this intent. */
  resume(): Promise<void>
  configureInstall(selection: SetupInstallSelection): Promise<void>
  /** Starts another scan only after the user chooses to retry a failure. */
  retryScan(): Promise<void>
  /** Ends the 98% wait at once so setup can go on; the owner's own AI keeps refreshing (POST /api/setup/scan/continue). */
  continueScan(): Promise<void>
  /** Hands the storage choice to the installer waiting in the terminal (POST /api/setup/choice). */
  choose(choice: SetupChoice): Promise<void>
  /** Finishes setup for this machine with the tools picked on Finish Setup; the terminal exits (POST /api/setup/complete). */
  complete(tools: string[], telemetry?: SetupEvent[]): Promise<void>
  search(query: string): Promise<MemoryResult[]>
  /** Live workers can write a new handoff without a search result. Sample data never calls the worker. */
  saveHandoff?: (note: ReturnType<typeof noteFor>) => Promise<number>
  /** Keep as note: saves `text` as a new memory (POST /api/memory/save) and answers its observation id. */
  keepNote(record: MemoryResult, text: string): Promise<number>
  /** Removes a note this page saved, once its edited copy is saved (DELETE /api/observation/:id). */
  forgetNote(id: number): Promise<void>
}

export const EMPTY_SETUP_DATA: SetupData = {
  connectionError: null,
  connectionErrorKind: null,
  choice: null,
  install: undefined,
  scan: { agents: [], percent: 0, phase: 'idle', done: false, error: null },
  reveal: { goals: null, work: null, rules: null, focusAreas: null, requests: [], requestReadErrorCount: 0 },
  extraction: null,
  recentPrompts: [],
  installer: null,
  detectedTools: [],
  suggestions: [],
}

/**
 * The connection failure the page shows above the screen, or null. The first load's failure is also the stopped
 * scan's own failure: while the scan screen shows that stop, the page says it there instead, once.
 */
export function connectionFailureAbove(data: Pick<SetupData, 'connectionError' | 'connectionErrorKind' | 'scan'>, step: SetupStep): SetupFailure | null {
  if (data.connectionError === null) return null
  if (step === 'scan' && data.scan.phase === 'failed' && data.scan.error === data.connectionError) return null
  // Every writer sets the kind with the error; without one the page's own state is off, which is the "page" words.
  return { kind: data.connectionErrorKind ?? 'page', detail: data.connectionError }
}

/** The worker's answers, trimmed to what this file reads. `errorKind` is the page's own: the worker never sends it. */
interface WorkerScanState extends Omit<SetupScanView, 'agents' | 'errorKind'> {
  /** An older worker sends no canRunSetup / cannotRunReason. */
  agents: Array<Omit<SetupScanAgent, 'canRunSetup' | 'cannotRunReason'> & Partial<Pick<SetupScanAgent, 'canRunSetup' | 'cannotRunReason'>> & { fromMemory?: number; fromTranscripts?: number }>
  recentPrompts?: SetupRecentPrompt[]
}
interface WorkerSetupState {
  status: SetupStatus
  choice?: SetupChoice | null
  install?: SetupInstallState | null
  installer?: SetupInstallerView | null
}

async function workerJson<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response
  // fetch rejects only when no answer arrived; the browser's own words ("Failed to fetch") go to the Details fold.
  try { response = await fetch(url, { cache: 'no-store', ...init }) } catch (error) {
    throw new SetupRequestError('unreachable', error instanceof Error ? error.message : String(error))
  }
  let answer: unknown = null
  try { answer = await response.json() } catch { /* A body that isn't JSON leaves only the status to report. */ }
  if (!response.ok) {
    const reason = (answer as { error?: unknown } | null)?.error
    throw new SetupRequestError('refused', typeof reason === 'string' ? reason : `The worker answered ${response.status} for ${url}.`, response.status)
  }
  return answer as T
}
const postJson = <T>(url: string, body: unknown, signal?: AbortSignal) => workerJson<T>(url, { signal, method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

/** Whether this machine still has the funnel to go through. A worker without the endpoint (older) has nothing to show. */
export async function setupPending(): Promise<boolean> {
  const response = await fetch('/api/setup/state', { cache: 'no-store' })
  if (!response.ok) return false
  const state = await response.json() as WorkerSetupState
  return hasPendingInstallSetup(state)
}

const toScanView = (scan: WorkerScanState): SetupScanView => ({
  agents: scan.agents.map(({ id, label, detected, prompts, canRunSetup, cannotRunReason }) => ({
    id, label, detected, prompts, canRunSetup: canRunSetup ?? null, cannotRunReason: cannotRunReason ?? null,
  })),
  percent: scan.percent, phase: scan.phase, done: scan.done, error: scan.error,
})

async function saveNote(note: ReturnType<typeof noteFor>, handoff = false): Promise<number> {
  const url = handoff ? '/api/memory/save?setupHandoff=true' : '/api/memory/save'
  const signal = handoff ? AbortSignal.timeout(15_000) : undefined
  const saved = await postJson<{ success?: boolean; id?: unknown; reason?: unknown }>(url, note, signal)
  // A project exclusion can return HTTP 200. Only a local observation receipt confirms a save.
  if (saved.success !== true || typeof saved.id !== 'number' || !Number.isSafeInteger(saved.id) || saved.id <= 0) {
    const error = new SetupRequestError('refused', `The note was not saved${typeof saved.reason === 'string' ? `: ${saved.reason}` : '.'}`)
    if (handoff && isMemorySaveRefusalReason(saved.reason)) error.noteRefusal = saved.reason
    throw error
  }
  return saved.id
}

let retryLocalScan: (() => Promise<void>) | null = null
/** Ends the 98% wait at once, set while the page is subscribed; the refresh keeps running. */
let continueLocalScan: (() => Promise<void>) | null = null
let acknowledgeInstallConnection: (() => void) | null = null

/**
 * The local worker: the prompt scan (started here when it has not run, then followed on the work view's event
 * stream), the setup state, and the Reveal's sets from the work view snapshot.
 */
export const localSetupSource: SetupSource = {
  kind: 'local',
  subscribe(onData) {
    let data = EMPTY_SETUP_DATA
    let closed = false
    let scanRevision = 0
    let stateRevision = 0
    const publish = (changes: Partial<SetupData>) => { if (closed) return; data = { ...data, ...changes }; onData(data) }
    const applyScan = (scan: WorkerScanState) => {
      scanRevision++
      publish({
        scan: toScanView(scan),
        recentPrompts: scan.recentPrompts ?? [],
        // Finish Setup pre-ticks the tools the scan found on this machine.
        detectedTools: scan.agents.filter((agent) => agent.detected).map((agent) => agent.id).filter((id) => SETUP_TOOLS.some((tool) => tool.id === id)),
      })
    }
    const applyState = (state: WorkerSetupState) => {
      stateRevision++
      publish({
        connectionError: null,
        connectionErrorKind: null,
        choice: state.choice ?? null,
        install: state.install ?? null,
        installer: state.installer ? { stage: state.installer.stage, error: state.installer.error } : null,
      })
      void ensureScanStarted()
    }
    // Goals, work and rules land in the work view snapshot as the extraction saves each one.
    const applySnapshot = (snapshot: SnapshotWithSetup) => {
      const extraction = snapshot.setup?.extraction ?? null
      const goals = snapshot.goals ? [...snapshot.goals.areas, ...snapshot.goals.asks].map((item) => item.title) : []
      publish({
        reveal: revealFromSnapshot(snapshot),
        extraction: extraction && { state: extraction.state, step: extraction.step },
        // "What's next?" chips: the person's own goals and open asks.
        suggestions: [...new Set(goals)].slice(0, 4),
      })
    }
    onData(data)
    const stream = new EventSource('/api/work-view/events')
    // A frame that is not a JSON object is skipped with a warning, not thrown:
    // these listeners run outside React's error boundaries (see parseSseFrame).
    const onFrame = <T>(event: Event, apply: (frame: T) => void, isShaped: (frame: Record<string, unknown>) => boolean = () => true): void => {
      applySseFrame(event.type, (event as MessageEvent<string>).data, apply, isShaped)
    }
    // applyScan reads scan.agents, so a scan frame without that list is skipped.
    stream.addEventListener('setup-scan', (event) => onFrame<WorkerScanState>(event, applyScan, (frame) => Array.isArray(frame.agents)))
    stream.addEventListener('setup-state', (event) => onFrame<WorkerSetupState>(event, applyState))
    stream.addEventListener('work-view', (event) => onFrame<SnapshotWithSetup>(event, applySnapshot, (frame) =>
      Array.isArray(frame.humanRequests) && Array.isArray(frame.agents)
      && typeof (frame.source as { connected?: unknown } | null)?.connected === 'boolean'))
    const startScan = async () => {
      const revision = scanRevision
      const started = await postJson<WorkerScanState>('/api/setup/scan', {})
      if (!closed && scanRevision === revision) applyScan(started)
    }
    // The page's Continue at 98%: the worker finishes the wait and answers the finished scan, which the page shows
    // before it moves on. The refresh itself keeps running in the background.
    const continueScan = async () => {
      const continued = await postJson<WorkerScanState>('/api/setup/scan/continue', {})
      // Unlike a start, this answer is newer than every frame before it: the worker only answers after it finished
      // the wait, so applying it unconditionally is what lets the page leave the scan on the same click.
      if (!closed) applyScan(continued)
    }
    let initialScanLoaded = false
    let startingScan = false
    const ensureScanStarted = async () => {
      if (!initialScanLoaded || startingScan || closed || data.scan.phase !== 'idle'
        || (data.choice && choiceLocked(data.installer?.stage))
        || data.install === undefined || (data.install && data.install.status !== 'ready')) return
      startingScan = true
      try { await startScan() }
      catch (error) {
        const failure = toSetupFailure(error)
        if (!closed) publish({ scan: { ...data.scan, phase: 'failed', error: failure.detail, errorKind: failure.kind } })
      }
      finally { startingScan = false }
    }
    const acknowledgeConnection = () => {
      publish({ connectionError: null, connectionErrorKind: null })
      void ensureScanStarted()
    }
    acknowledgeInstallConnection = acknowledgeConnection
    // Retrying may repeat extraction, so only the page's explicit action invokes this.
    retryLocalScan = startScan
    continueLocalScan = continueScan
    let requestedAtRevision = scanRevision
    const requestedStateRevision = stateRevision
    void (async () => {
      const [scan, state] = await Promise.all([workerJson<WorkerScanState>('/api/setup/scan'), workerJson<WorkerSetupState>('/api/setup/state')])
      if (closed) return
      if (stateRevision === requestedStateRevision) applyState(state)
      // The event stream can advance while GET or POST is in flight. Never restore an older phase.
      if (scanRevision === requestedAtRevision) applyScan(scan)
      initialScanLoaded = true
      requestedAtRevision = scanRevision
      // A failed installer connection is not a failed scan. Keep the actual scan
      // state so an explicit retry can continue as soon as installation is ready.
      if (hasPendingInstallSetup(state)) {
        try { await postJson('/api/setup/resume', {}) }
        catch (error) {
          const failure = toSetupFailure(error)
          if (!closed) publish({ connectionError: failure.detail, connectionErrorKind: failure.kind })
        }
      }
      await ensureScanStarted()
    })().catch((error: unknown) => {
      // A late startup error must not replace progress or results already received from the stream.
      if (!closed && (scanRevision === requestedAtRevision || data.scan.phase === 'idle')) {
        const failure = toSetupFailure(error)
        // The page shows this once: in the stopped scan when the scan screen is up, otherwise above the heading.
        // `install` stays as the worker last said (undefined when it never answered): the page shows the stopped scan
        // without claiming the installation finished.
        publish({ connectionError: failure.detail, connectionErrorKind: failure.kind, scan: { ...data.scan, phase: 'failed', error: failure.detail, errorKind: failure.kind } })
      }
    })
    return () => {
      closed = true
      if (retryLocalScan === startScan) retryLocalScan = null
      if (continueLocalScan === continueScan) continueLocalScan = null
      if (acknowledgeInstallConnection === acknowledgeConnection) acknowledgeInstallConnection = null
      stream.close()
    }
  },
  async resume() { await postJson('/api/setup/resume', { retry: true }); acknowledgeInstallConnection?.() },
  async configureInstall(selection) { await postJson('/api/setup/install', selection); acknowledgeInstallConnection?.() },
  async retryScan() {
    // Nothing was sent: the page has no connection to start from, so its words are the page's own (reload).
    if (!retryLocalScan) throw new SetupRequestError('page', 'The setup page is not connected to the worker. Reload it to try again.')
    await retryLocalScan()
  },
  async continueScan() {
    if (!continueLocalScan) throw new SetupRequestError('page', 'The setup page is not connected to the worker. Reload it to try again.')
    await continueLocalScan()
  },
  async choose(choice) { await postJson('/api/setup/choice', { branch: choice.branch, memoryBilling: choice.memoryBilling }) },
  async complete(tools, telemetry) { await postJson('/api/setup/complete', { tools, ...(telemetry?.length ? { telemetry } : {}) }) },
  async search(query) { return toMemoryResults(await workerJson<WorkerSearchResult>(searchUrl(query))) },
  // The handoff waits for a receipt before leaving setup. A stalled worker must release navigation and keep the draft.
  saveHandoff: note => saveNote(note, true),
  keepNote: (record, text) => saveNote(noteFor(record, text)),
  async forgetNote(id) { await workerJson(`/api/observation/${id}`, { method: 'DELETE' }) },
}

export { SETUP_TOOLS, type SetupTool } from './agent-connections'

/** The install selection is authoritative: Finish Setup lists the agents it set up. */
export function setupToolsForInstall(install: SetupInstallState | null | undefined): SetupTool[] {
  if (!install?.selection) return SETUP_TOOLS
  return install.catalog.agents.filter(agent => install.selection!.agents.includes(agent.id)).map((agent): SetupTool => ({
    id: agent.id, name: agent.label, installed: true,
  }))
}
