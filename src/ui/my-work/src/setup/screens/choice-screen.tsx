import { ArrowRightIcon, CheckIcon } from 'lucide-react'
import { useI18n } from '@/lib/i18n'
import atHome from '../assets/at-home-modern-computer.webp'
import { PageHeading, SetupActions, SetupButton, type SetupBack } from './shared'

/**
 * Storage: memories stay on this computer. One local card, no account needed.
 */
export function ChoiceScreen({ saving = false, back, onChoose }: { saving?: boolean; back?: SetupBack | null; onChoose: () => void }) {
  const { t } = useI18n()
  return (
    <section aria-labelledby="choice-title">
      <PageHeading id="choice-title" title={t('Choose where your memory lives')} />
      <form onSubmit={(event) => { event.preventDefault(); onChoose() }}>
        <fieldset className="memory-cards" disabled={saving}>
          <legend className="sr-only">{t('Choose where to store your memory')}</legend>
          <label className="memory-card">
            <input className="memory-radio sr-only" type="radio" name="memory-option" value="home" aria-label={t('This computer, free')} checked readOnly />
            <span className="memory-card-marks" aria-hidden="true"><span className="radio-mark"><CheckIcon strokeWidth={3} /></span><span className="selected-badge">{t('Selected')}</span></span>
            <span className="memory-art memory-art-home"><img className="memory-artwork" src={atHome} alt={t('A modern silver desktop computer displaying the CMEM brain mark')} width={840} height={840} loading="eager" decoding="async" /></span>
            <span className="card-copy">
              <span className="card-title">{t('This computer')}</span>
              <span className="card-price">{t('Free')}</span>
              <span className="card-gets">
                <span><CheckIcon aria-hidden="true" />{t('Memory stays on this computer')}</span>
                <span><CheckIcon aria-hidden="true" />{t('Your Claude account writes the memories')}</span>
                <span><CheckIcon aria-hidden="true" />{t('No claude-mem account needed')}</span>
              </span>
            </span>
          </label>
        </fieldset>
        <SetupActions back={saving ? null : back}>
          <SetupButton type="submit" busy={saving}>{t('Use this computer')} <ArrowRightIcon aria-hidden="true" /></SetupButton>
        </SetupActions>
      </form>
    </section>
  )
}
