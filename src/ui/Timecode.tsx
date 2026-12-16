import { useMemo, useState } from 'react'
import { parseTimecode, timecodeOffsets, type TimecodeReading } from '../core/timecode'
import { t } from './i18n'

type Row = { id: number; name: string; text: string; at: number }

const FPS = [23.976, 24, 25, 29.97, 30, 50, 59.94, 60]
const THRESHOLD = 1

type TextDetectorLike = { detect: (img: ImageBitmap) => Promise<{ rawValue: string }[]> }
const detector = (): TextDetectorLike | null => {
  const C = (globalThis as unknown as { TextDetector?: new () => TextDetectorLike }).TextDetector
  return C ? new C() : null
}

/**
 * Timecode-Versatz per Foto (Issue #34), Web-Fallback ohne natives Plugin: Foto vom Kameradisplay
 * (Aufnahmezeit = Handyuhr, aus dem Foto), Text per Texterkennung des Browsers, sonst abtippen.
 */
export function TimecodePanel() {
  const [fps, setFps] = useState(25)
  const [rows, setRows] = useState<Row[]>([])
  const canOcr = useMemo(() => detector() !== null, [])

  const patch = (id: number, p: Partial<Row>) => setRows((r) => r.map((x) => (x.id === id ? { ...x, ...p } : x)))
  const add = () => setRows((r) => [...r, { id: Date.now() + r.length, name: `${t('tcCameraName')} ${r.length + 1}`, text: '', at: Date.now() }])

  const onPhoto = async (row: Row, file: File) => {
    patch(row.id, { at: file.lastModified || Date.now() })
    const d = detector()
    if (!d) return
    try {
      const found = await d.detect(await createImageBitmap(file))
      const hit = found.map((f) => f.rawValue).find((v) => parseTimecode(v, fps))
      if (hit) patch(row.id, { text: hit })
    } catch {
      /* Erkennung fehlgeschlagen: der Text wird abgetippt */
    }
  }

  const valid = rows.filter((r) => parseTimecode(r.text, fps))
  const readings: TimecodeReading[] = valid.map((r) => ({ cameraId: String(r.id), tc: parseTimecode(r.text, fps)!, fps, capturedAtMs: r.at }))
  const offsets = new Map(timecodeOffsets(readings, THRESHOLD).map((o) => [o.cameraId, o]))

  return (
    <details className="sheet-section timecode-panel">
      <summary>{t('tcTitle')}</summary>
      <p className="hint">{t('tcHint')}</p>
      <label>
        {t('tcFps')}{' '}
        <select value={fps} onChange={(e) => setFps(Number(e.target.value))}>
          {FPS.map((f) => <option key={f} value={f}>{f}</option>)}
        </select>
      </label>
      {!canOcr && <p className="hint">{t('tcNoOcr')}</p>}
      <table className="table">
        <thead>
          <tr><th>{t('tcCameraName')}</th><th>{t('tcPhoto')}</th><th>{t('tcText')}</th><th>{t('tcOffset')}</th></tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const ok = parseTimecode(r.text, fps) !== null
            const o = offsets.get(String(r.id))
            return (
              <tr key={r.id}>
                <td><input value={r.name} aria-label={t('tcCameraName')} onChange={(e) => patch(r.id, { name: e.target.value })} /></td>
                <td>
                  <input type="file" accept="image/*" capture="environment" aria-label={t('tcPhoto')} onChange={(e) => { const f = e.target.files?.[0]; if (f) void onPhoto(r, f) }} />
                </td>
                <td>
                  <input value={r.text} placeholder="10:20:30:12" aria-label={t('tcText')} aria-invalid={r.text !== '' && !ok} onChange={(e) => patch(r.id, { text: e.target.value, at: r.text ? r.at : Date.now() })} />
                  {r.text !== '' && !ok && <span className="hint"> {t('tcInvalid')}</span>}
                </td>
                <td>
                  {o && (o.cameraId === String(valid[0]?.id)
                    ? <span>{t('tcReference')}</span>
                    : <span className={o.needsJam ? 'is-error' : ''}>{t('tcFrames', { n: o.frames })} · {o.needsJam ? t('tcJam') : t('tcOk')}</span>)}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <button className="btn" onClick={add}>{t('tcAddCamera')}</button>
      <p className="hint">{t('tcThreshold', { n: THRESHOLD })}</p>
    </details>
  )
}
