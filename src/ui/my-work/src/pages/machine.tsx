// This computer (`?view=machine`): local worker diagnostics only. Reached by old bookmarks; no cloud sync status.
import { useEffect, useState } from 'react'
import { useI18n } from '@/lib/i18n'
import { readWorkerVersion, type WorkerVersionRead } from '@/live/worker-version'
import { useConnection, useWorkModel } from '@/store'

export function Machine() {
  const { t } = useI18n()
  const connection = useConnection()
  const { sourceKind, sourceHealth } = useWorkModel()
  const [version, setVersion] = useState<WorkerVersionRead>({ state: 'reading' })
  useEffect(() => {
    let current = true
    void readWorkerVersion((input, init) => fetch(input, init)).then((answer) => { if (current) setVersion(answer) })
    return () => { current = false }
  }, [])
  return (
    <section aria-labelledby="machine-title" className="panel space-y-3">
      <h1 id="machine-title" tabIndex={-1} className="text-page-title-phone md:text-page-title">{t('This computer')}</h1>
      <p className="text-muted-foreground">
        {sourceKind === 'sample' ? t('Sample data · not your work')
          : sourceHealth.connected ? t('Local work is available.') : t('The worker answered, but could not read your saved work. It may be busy; try again in a moment.')}
      </p>
      <p className="text-sm text-muted-foreground">{t('Live feed')}: {t(connection.label)}</p>
      <p className="text-sm text-muted-foreground">
        {t('Worker version')}: {version.state === 'read' ? version.version : version.state === 'reading' ? t('Reading…') : version.state === 'refused' ? version.reason ?? t('Not read') : version.state === 'failed' ? t('Couldn’t read it.') : ''}
      </p>
    </section>
  )
}
