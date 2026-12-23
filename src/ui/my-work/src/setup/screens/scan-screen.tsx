import { ArrowRightIcon, CheckIcon } from 'lucide-react'
import { DottedGlowBackground } from '@/components/aceternity/dotted-glow-background'
import { interpolate, useI18n } from '@/lib/i18n'
import { type SetupFailure, type SetupScanPhase, type SetupScanView } from '../setup-data'
import { organizingStatus, scanAgentStatus } from '../setup-scan-status'
import type { WorkerExtraction } from '../setup-reveal'
import { PageHeading, SetupActions, SetupButton, SetupError, ToolMark, type SetupBack } from './shared'

/** PROTO savings.js status phrases, one per scan phase. A stopped scan says what happened in its own alert instead. */
// Organizing is worded per pass by organizingStatus() below, so its static phrase would be a second definition.
const STATUS: Record<Exclude<SetupScanPhase, 'organizing'>, string | null> = {
  idle: 'Finding your recent work.',
  reading: 'Finding your recent work.',
  checking: 'Finding the context behind your work.',
  saving: 'Preparing your overview.',
  done: 'Your scan is done. Continue to see what it found.',
  failed: null,
}

/**
 * Step 1: each detected agent ticks in and its prompt count climbs while the worker reads the last 30 days. When the
 * scan finishes the page moves on to the Reveal by itself, as it always has; Back waits while the scan runs. The done
 * state, with its Continue, shows only when the person comes Back from the Reveal to look at the scan again.
 */
export function ScanScreen({ scan, organizingStep, back, onRetry, retrying, retryError, onSkip, onContinue, onContinueScan, continueError, continuing }: {
  scan: SetupScanView
  /** Which of the owner's own AI's passes is running, while the scan sits at 98% (the work view's extraction step). */
  organizingStep?: WorkerExtraction['step']
  back?: SetupBack | null
  onRetry: () => void
  retrying: boolean
  retryError: SetupFailure | null
  /** "Skip the scan" after it stopped: setup goes on without it. */
  onSkip?: () => void
  onContinue?: () => void
  /** The 98% Continue: ends the wait for the owner's own AI and goes on; the refresh keeps running. */
  onContinueScan?: () => void
  continueError?: SetupFailure | null
  continuing?: boolean
}) {
  const { t } = useI18n()
  const detected = scan.agents.filter((agent) => agent.detected)
  const stopped = scan.phase === 'failed'
  const count = (prompts: number) => interpolate(t('{count} messages'), { count: prompts.toLocaleString('en-US') })
  // At 98% the line follows the refresh as each part lands instead of holding one sentence (#6615).
  const status = scan.phase === 'organizing' ? organizingStatus(organizingStep ?? null) : STATUS[scan.phase]
  return (
    <section aria-labelledby="scan-title">
      <PageHeading id="scan-title" title={t('Finding your recent work.')} lead={detected.map((agent) => agent.label).join(' · ') || undefined} />
      <div className="panel is-memory scan-panel">
        {/* Texture only (C1): still and faint, drawn once (speedScale 0), hidden from screen readers. */}
        <DottedGlowBackground className="scan-dots" gap={16} radius={1.2} color="rgba(75, 70, 200, 0.5)" glowColor="rgba(91, 87, 230, 0.9)" opacity={0.28} speedScale={0} />
        {detected.length > 0 && (
          <ul className="scan-agents" aria-label={t('Agents found on this computer')}>
            {detected.map((agent) => {
              const agentStatus = scanAgentStatus(agent)
              return (
                <li key={agent.id} className={agentStatus.note ? 'cannot-run' : undefined}>
                  <span className="check" aria-hidden="true"><CheckIcon strokeWidth={3} /></span>
                  <ToolMark id={agent.id} name={agent.label} />
                  <span className="scan-agent-name">{agent.label} <span className="detected">({t(agentStatus.label)})</span></span>
                  <span className="count tabular">{count(agent.prompts)}</span>
                  {agentStatus.note && <span className="scan-agent-note">{t(agentStatus.note)}</span>}
                </li>
              )
            })}
          </ul>
        )}
        <div className="scan-meter">
          <progress max={100} value={scan.percent} aria-label={t('Scan progress')}>{scan.percent}%</progress>
          <span className="scan-percent tabular" aria-hidden="true">{scan.percent}%</span>
        </div>
        {status && <p className="scan-status" role="status" aria-live="polite">{t(status)}</p>}
        {scan.phase === 'organizing' && continueError && <SetupError title={t('Couldn’t end the wait.')} failure={continueError} />}
        {stopped && (retryError
          ? <SetupError title={t('Couldn’t start the scan again.')} failure={retryError} />
          : <SetupError title={scan.errorKind || scan.percent === 0 ? t('The scan couldn’t start.') : t('The scan stopped.')}
            // A page that could not reach the worker says so; any other stop says the conversations are safe.
            check={scan.errorKind === 'unreachable' ? undefined : t('Your conversations are on this computer. Setup can continue with new work.')}
            failure={scan.error ? { kind: scan.errorKind ?? 'refused', detail: scan.error } : null} />)}
      </div>
      <SetupActions back={back}>
        {stopped && <>
          {onSkip && <SetupButton look="outline" aria-disabled={retrying || undefined} onClick={onSkip}>{t('Continue with new work')}</SetupButton>}
          <SetupButton busy={retrying} busyLabel={t('Starting again…')} onClick={onRetry}>{t('Try again')}</SetupButton>
        </>}
        {/* 98% is not a dead end: it ends the wait at once, the refresh keeps running, and setup goes on (#6615). */}
        {scan.phase === 'organizing' && onContinueScan && <SetupButton look="outline" busy={continuing} busyLabel={t('Continuing…')} onClick={onContinueScan}>{t('Continue')} <ArrowRightIcon aria-hidden="true" /></SetupButton>}
        {scan.phase === 'done' && onContinue && <SetupButton onClick={onContinue}>{t('Continue')} <ArrowRightIcon aria-hidden="true" /></SetupButton>}
      </SetupActions>
    </section>
  )
}
