// The worker version, read from GET /api/version when the page opens. Pure, with .ts imports, so `node --test`
// loads it. A page never shows a version it did not read from the worker it reads its work from: until the read
// answers it says so, an answer that is not a version says what came back instead of leaving the row empty, and a
// host that runs no worker is not asked.

/** Where the worker says which claude-mem it runs (src/services/server/Server.ts). */
export const WORKER_VERSION_URL = '/api/version'

export const WORKER_VERSION_READ_STATES = ['reading', 'read', 'refused', 'failed', 'not-read-here'] as const
export type WorkerVersionReadState = (typeof WORKER_VERSION_READ_STATES)[number]

export type WorkerVersionRead =
  | { state: 'reading' }
  | { state: 'read'; version: string }
  /** The server answered with an error status; `reason` is its own sentence when it sent one (the gate does). */
  | { state: 'refused'; status: number; reason: string | null }
  /** No answer (the worker is down, the network failed), or one that held no version: the raw cause. */
  | { state: 'failed'; cause: string }
  /** The page's host runs no worker, so its /api/version would not be this page's worker: nothing is asked. */
  | { state: 'not-read-here' }

/** This computer's worker answers GET /api/version, so the read belongs to this page. */
export function workerVersionReadHere(_sharedViewerOwner: string | null = null): boolean {
  return true
}

const textField = (body: unknown, field: string): string | null => {
  const value = body && typeof body === 'object' ? (body as Record<string, unknown>)[field] : null
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

export async function readWorkerVersion(fetchImpl: (input: string, init?: RequestInit) => Promise<Response>): Promise<Exclude<WorkerVersionRead, { state: 'reading' | 'not-read-here' }>> {
  let response: Response
  try {
    response = await fetchImpl(WORKER_VERSION_URL, { headers: { Accept: 'application/json' } })
  } catch (cause) {
    return { state: 'failed', cause: cause instanceof Error ? cause.message : String(cause) }
  }
  const text = await response.text().catch(() => '')
  let body: unknown = null
  try { body = JSON.parse(text) } catch { /* not JSON: said below */ }
  if (!response.ok) return { state: 'refused', status: response.status, reason: textField(body, 'error') }
  const version = textField(body, 'version')
  // The whole answer is the cause: it folds under Details on the page, so nothing of it is hidden or cut.
  return version ? { state: 'read', version } : { state: 'failed', cause: `The worker answered ${response.status} without a version: ${text || '(empty)'}` }
}
