import { ArrowRightIcon, CheckIcon } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { useI18n } from '@/lib/i18n'
import type { SetupTool } from '../setup-data'
import { PageHeading, SetupActions, SetupButton, ToolMark, type SetupBack } from './shared'

/**
 * Step 5: the tools the install step set up on this computer, then Finish setup.
 * Detected tools come pre-ticked.
 */
export function FinishSetupScreen({ tools, selected, onSelect, back, onContinue }: {
  tools: SetupTool[]
  selected: string[]
  onSelect: (selected: string[]) => void
  /** Absent once the installer has applied the choice and there is no earlier screen left to change. */
  back?: SetupBack | null
  onContinue: () => void
}) {
  const { t } = useI18n()
  const [showError, setShowError] = useState(false)
  const toggle = (id: string, on: boolean) => {
    const next = on ? [...selected, id] : selected.filter((entry) => entry !== id)
    onSelect(tools.map((tool) => tool.id).filter((toolId) => next.includes(toolId)))
    if (next.length) setShowError(false)
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (selected.length === 0) {
      setShowError(true)
      document.querySelector<HTMLInputElement>('input[name="finish-tools"]')?.focus()
      return
    }
    onContinue()
  }
  const connected = tools.filter((tool) => tool.installed)
  const addable = tools.filter((tool) => !tool.installed)
  return (
    <section aria-labelledby="finish-setup-title">
      <PageHeading id="finish-setup-title" title={t('Connect your tools')} />
      <form onSubmit={submit} noValidate>
        <div className="panel finish-tools">
          <fieldset>
            <legend>{t('Use your memory in these tools')}</legend>
            {connected.length > 0 && <>
              <h3 className="finish-group">{t('Connected on this computer')}</h3>
              <ul className="tool-connected">
                {connected.map((tool) => (
                  <li key={tool.id}><ToolMark id={tool.id} name={tool.name} /><span>{tool.name}<small className="tool-installed"><CheckIcon aria-hidden="true" />{t('Connected')}</small></span></li>
                ))}
              </ul>
            </>}
            {addable.length > 0 && <>
              {connected.length > 0 && <h3 className="finish-group">{t('Add more')}</h3>}
              <div className="tool-options">
                {addable.map((tool) => (
                  <label key={tool.id} className="tool-option">
                    <input type="checkbox" name="finish-tools" value={tool.id} checked={selected.includes(tool.id)} onChange={(event) => toggle(tool.id, event.target.checked)} />
                    <span className="tick" aria-hidden="true"><CheckIcon strokeWidth={3} /></span>
                    <ToolMark id={tool.id} name={tool.name} />
                    <span>{tool.name}</span>
                  </label>
                ))}
              </div>
            </>}
          </fieldset>
          {showError && <p className="tool-error" role="alert">{t('Select at least one tool to continue.')}</p>}
        </div>
        <SetupActions back={back}>
          <SetupButton type="submit">{t('Finish setup')} <ArrowRightIcon aria-hidden="true" /></SetupButton>
        </SetupActions>
      </form>
    </section>
  )
}
