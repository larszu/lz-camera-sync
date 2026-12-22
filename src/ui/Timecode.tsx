import { useEffect, useMemo, useState } from 'react'
import { ScanText } from 'lucide-react'
import { parseTimecode, timecodeOffsets, type TimecodeReading } from '../core/timecode'
import { t } from './i18n'
import { update, type Live, type Persisted } from './store'
import { TimecodeScanner } from './TimecodeScanner'

type Row = { id: number; serial?: string; name: string; text: string; at: number }

/** 29.97 und 59.94 zählt die Kamera je nach „Time Code Format“ mit oder ohne ausgelassene Bilder. */
const RATES: { label: string; fps: number; dropFrame?: boolean }[] = [
  { label: '23.976', fps: 23.976 },
  { label: '24', fps: 24 },
  { label: '25', fps: 25 },
  { label: '29.97 DF', fps: 29.97, dropFrame: true },
  { label: '29.97 NDF', fps: 29.97, dropFrame: false },
  { label: '30', fps: 30 },
  { label: '50', fps: 50 },
  { label: '59.94 DF', fps: 59.94, dropFrame: true },
  { label: '59.94 NDF', fps: 59.94, dropFrame: false },
  { label: '60', fps: 60 },
]
const THRESHOLD = 1

/** Mit Vorzeichen: +3, −2, 0. */
export const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0')

type TextDetectorLike = { detect: (img: ImageBitmap) => Promise<{ rawValue: string }[]> }
const detector = (): TextDetectorLike | null => {
  const C = (globalThis as unknown as { TextDetector?: new () => TextDetectorLike }).TextDetector
  return C ? new C() : null
}

/**
 * Timecode-Versatz zwischen Kameras (Issue #34). In der Handy-App liest die Handykamera den
 * laufenden Timecode vom Kameradisplay (lzHost.readText). Ohne natives Plugin bleibt das Foto
 * (Aufnahmezeit = Handyuhr) mit der Texterkennung des Browsers, sonst abtippen.
 */
export function TimecodePanel({ live, data }: { live: Live[]; data: Persisted }) {
  const [rate, setRate] = useState(RATES[2])
  const { fps, dropFrame } = rate
  const [rows, setRows] = useState<Row[]>([])
  const [scanning, setScanning] = useState<number | null>(null)
  const readText = window.lzHost?.readText
  const canOcr = useMemo(() => detector() !== null, [])

  const patch = (id: number, p: Partial<Row>) => setRows((r) => r.map((x) => (x.id === id ? { ...x, ...p } : x)))
  /** Die nächste verbundene Kamera, die noch fehlt; sonst eine freie Zeile. */
  const add = () => {
    const cam = live.map((l) => data.cameras[l.serial]).find((c) => c && !rows.some((r) => r.serial === c.serial))
    const row: Row = { id: Date.now() + rows.length, serial: cam?.serial, name: cam?.label ?? `${t('tcCameraName')} ${rows.length + 1}`, text: '', at: Date.now() }
    setRows((r) => [...r, row])
    if (readText) setScanning(row.id)
  }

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
  const offsets = new Map(timecodeOffsets(readings, THRESHOLD, dropFrame).map((o) => [o.cameraId, o]))

  // Das Ergebnis bleibt bei der Kamera, auch wenn die Liste wieder leer ist.
  const results = JSON.stringify(
    valid.length > 1 ? valid.filter((r) => r.serial).map((r) => ({ serial: r.serial!, frames: offsets.get(String(r.id))!.frames, needsJam: offsets.get(String(r.id))!.needsJam, reference: valid[0].name })) : [],
  )
  useEffect(() => {
    const list = JSON.parse(results) as { serial: string; frames: number; needsJam: boolean; reference: string }[]
    if (!list.length) return
    const at = new Date().toISOString()
    update((d) => ({
      ...d,
      cameras: { ...d.cameras, ...Object.fromEntries(list.filter((x) => d.cameras[x.serial]).map(({ serial, ...x }) => [serial, { ...d.cameras[serial], timecode: { ...x, at } }])) },
    }))
  }, [results])

  const scanRow = rows.find((r) => r.id === scanning)

  return (
    <details className="sheet-section timecode-panel">
      <summary>{t('tcTitle')}</summary>
      <p className="hint">{t(readText ? 'tcHintScan' : 'tcHint')}</p>
      <label>
        {t('tcFps')}{' '}
        <select value={rate.label} onChange={(e) => setRate(RATES.find((r) => r.label === e.target.value)!)}>
          {RATES.map((r) => <option key={r.label}>{r.label}</option>)}
        </select>
      </label>
      {!canOcr && !readText && <p className="hint">{t('tcNoOcr')}</p>}
      <div className="table-wrap">
      <table className="table">
        <thead>
          <tr><th>{t('tcCameraName')}</th><th>{t(readText ? 'tcScan' : 'tcPhoto')}</th><th>{t('tcText')}</th><th>{t('tcOffset')}</th></tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const ok = parseTimecode(r.text, fps) !== null
            const o = offsets.get(String(r.id))
            return (
              <tr key={r.id}>
                <td><input value={r.name} aria-label={t('tcCameraName')} onChange={(e) => patch(r.id, { name: e.target.value })} /></td>
                <td>
                  {readText
                    ? <button onClick={() => setScanning(r.id)}><ScanText size={18} strokeWidth={1.5} strokeLinecap="square" aria-hidden /> {t('tcScan')}</button>
                    : <input type="file" accept="image/*" capture="environment" aria-label={t('tcPhoto')} onChange={(e) => { const f = e.target.files?.[0]; if (f) void onPhoto(r, f) }} />}
                </td>
                <td>
                  <input value={r.text} placeholder="10:20:30:12" aria-label={t('tcText')} aria-invalid={r.text !== '' && !ok} onChange={(e) => patch(r.id, { text: e.target.value, at: r.text ? r.at : Date.now() })} />
                  {r.text !== '' && !ok && <span className="hint"> {t('tcInvalid')}</span>}
                </td>
                <td>
                  {o && (o.cameraId === String(valid[0]?.id)
                    ? <span>{t('tcReference')}</span>
                    : <span className={o.needsJam ? 'is-error' : ''}>{t('tcFrames', { n: signed(o.frames) })} · {o.needsJam ? t('tcJam') : t('tcOk')}</span>)}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      </div>
      <button className="btn" onClick={add}>{t('tcAddCamera')}</button>
      <p className="hint">{t('tcThreshold', { n: THRESHOLD + 1 })}</p>
      {readText && scanRow && (
        <TimecodeScanner
          name={scanRow.name}
          fps={fps}
          dropFrame={dropFrame}
          readText={readText}
          onClose={() => setScanning(null)}
          onDone={(text, at) => {
            patch(scanRow.id, { text, at })
            setScanning(null)
          }}
        />
      )}
    </details>
  )
}
