/** App updates: a banner when a version is out, and the sheet with the three steps. */

import { useEffect, useState } from 'react'
import { ExternalLink } from 'lucide-react'
import type { UpdateState } from '../../electron/ptp-host'
import { locale, t } from './i18n'
import { Progress, Sheet } from './parts'

const host = () => window.lzHost?.updates

export function useUpdates(): UpdateState | undefined {
  const [state, setState] = useState<UpdateState>()
  useEffect(() => host()?.onState(setState), [])
  return state
}

export function UpdateBanner({ state, onOpen }: { state?: UpdateState; onOpen: () => void }) {
  if (!state?.version || !['available', 'loading', 'ready'].includes(state.state)) return null
  const v = state.version
  return (
    <div className="update" role="status">
      <span>{state.state === 'ready' ? t('updateReady', { v }) : state.state === 'loading' ? t('updateLoading', { v, pct: state.percent ?? 0 }) : t('updateAvailable', { v })}</span>
      <button onClick={onOpen}>{t('updateShow')}</button>
    </div>
  )
}

/** What the sheet says, apart from the changes. */
function message(s: UpdateState): string {
  const v = s.version ?? ''
  const error = s.error === 'mismatch' ? t('updateMismatch') : (s.error ?? '')
  switch (s.state) {
    case 'current':
      return t('updateCurrent', { v: s.installed })
    case 'available': {
      const text = t('updateFrom', { v, date: s.date ? new Date(s.date).toLocaleDateString(locale) : '', old: s.installed })
      return s.reason ? `${text} ${t(s.reason === 'system' ? 'updateNoSystem' : 'updateNoPackage')}` : text
    }
    case 'loading':
      return t('updateLoading', { v, pct: s.percent ?? 0 })
    case 'ready':
      return `${t('updateReady', { v })} ${s.mode === 'auto' ? t('updateReadyAuto') : s.file?.endsWith('.dmg') ? t('updateReadyMac') : t('updateReadyFile', { file: s.file ?? '' })}`
    case 'offline':
      return t('updateOffline')
    case 'failed':
      return t(s.step === 'download' ? 'updateLoadFailed' : 'updateFailed', { error })
    default:
      return t('updateChecking')
  }
}

export function UpdateSheet({ open, state, busy, onClose }: { open: boolean; state?: UpdateState; busy: boolean; onClose: () => void }) {
  // Opening the sheet asks again, unless a version is already on its way.
  useEffect(() => {
    if (open) void host()?.check()
  }, [open])
  const s = state ?? { state: 'checking' as const, installed: '', page: '' }
  const retry = s.state === 'offline' || s.state === 'failed'
  return (
    <Sheet open={open} onClose={onClose} title={t('updateTitle')}>
      <p className="next-text" aria-live="polite">
        {message(s)}
      </p>
      {s.state === 'available' && <pre className="update-notes">{s.notes || t('updateNoNotes')}</pre>}
      {s.state === 'loading' && <Progress value={(s.percent ?? 0) / 100} />}
      {s.state === 'ready' && busy && <p className="hint">{t('updateBusy')}</p>}
      <div className="actions end">
        {s.page && (
          <a className="guide-sony" href={s.page} target="_blank" rel="noreferrer">
            <ExternalLink size={14} strokeWidth={1.5} strokeLinecap="square" aria-hidden /> {t('updatePage')}
          </a>
        )}
        {s.state === 'loading' && <button onClick={() => void host()?.cancel()}>{t('updateCancel')}</button>}
        {s.state === 'available' && s.mode && (
          <button className="primary" onClick={() => void host()?.download()}>
            {t('updateGet', { mb: Math.round((s.size ?? 0) / 1e6) })}
          </button>
        )}
        {retry && (
          <button className="primary" onClick={() => void (s.step === 'download' ? host()?.download() : host()?.check())}>
            {t(s.step === 'download' ? 'updateRetry' : 'updateAgain')}
          </button>
        )}
        {s.state === 'ready' && (
          <button className="primary" disabled={busy} onClick={() => void host()?.install()}>
            {t(s.mode === 'auto' ? 'updateRestart' : s.file?.endsWith('.dmg') ? 'updateOpenImage' : 'updateShowFile')}
          </button>
        )}
      </div>
    </Sheet>
  )
}
