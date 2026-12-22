import { useEffect, useRef, useState } from 'react'
import { formatTimecode, parseTimecode, settleTimecode, type TimecodeSample } from '../core/timecode'
import { t } from './i18n'
import { Sheet } from './parts'

/** The part of the picture that is read, as fractions; .scan-frame shows it. */
const FRAME = { x: 0.06, y: 0.35, w: 0.88, h: 0.3 }
const MAX_WIDTH = 1000

type ReadText = (jpeg: Uint8Array) => Promise<string[]>

/** Point at a camera's display until the running timecode is certain, then report it with its time. */
export function TimecodeScanner({ name, fps, dropFrame, readText, onDone, onClose }: { name: string; fps: number; dropFrame?: boolean; readText: ReadText; onDone: (tc: string, atMs: number) => void; onClose: () => void }) {
  return (
    <Sheet open onClose={onClose} kicker={name} title={t('tcScanTitle')}>
      <Finder fps={fps} dropFrame={dropFrame} readText={readText} onDone={onDone} />
    </Sheet>
  )
}

function Finder({ fps, dropFrame, readText, onDone }: { fps: number; dropFrame?: boolean; readText: ReadText; onDone: (tc: string, atMs: number) => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const [seen, setSeen] = useState('')
  const [standing, setStanding] = useState(false)
  const [error, setError] = useState('')
  const done = useRef(onDone)
  done.current = onDone

  useEffect(() => {
    let alive = true
    let stream: MediaStream | undefined
    let samples: TimecodeSample[] = []
    const canvas = document.createElement('canvas')

    const read = async (v: HTMLVideoElement, atMs: number) => {
      const w = v.videoWidth * FRAME.w
      const h = v.videoHeight * FRAME.h
      const scale = Math.min(1, MAX_WIDTH / w)
      canvas.width = Math.round(w * scale)
      canvas.height = Math.round(h * scale)
      canvas.getContext('2d', { willReadFrequently: true })!.drawImage(v, v.videoWidth * FRAME.x, v.videoHeight * FRAME.y, w, h, 0, 0, canvas.width, canvas.height)
      const jpeg = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.9))
      if (!jpeg) return
      const lines = await readText(new Uint8Array(await jpeg.arrayBuffer()))
      if (!alive) return
      const tc = [...lines, lines.join(' ')].map((l) => parseTimecode(l, fps)).find((x) => x !== null)
      if (!tc) return
      setSeen(formatTimecode(tc))
      samples = [...samples, { tc, atMs }].slice(-20)
      const r = settleTimecode(samples, fps, dropFrame)
      setStanding(r.state === 'standing')
      if (r.state === 'running') {
        alive = false
        done.current(formatTimecode(r.sample.tc), r.sample.atMs)
      }
    }

    const next = (v: HTMLVideoElement) => {
      if (!alive) return
      // captureTime: when the sensor saw the picture, not when it reached the page.
      v.requestVideoFrameCallback((now, meta) => {
        void read(v, performance.timeOrigin + (meta.captureTime ?? now))
          .catch((e: Error) => alive && setError(e.message))
          .finally(() => next(v))
      })
    }

    void (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } } })
        const v = video.current
        if (!alive || !v) return stream.getTracks().forEach((x) => x.stop())
        v.srcObject = stream
        await v.play()
        next(v)
      } catch (e) {
        if (alive) setError(t('tcScanNoCamera', { error: (e as Error).message }))
      }
    })()
    return () => {
      alive = false
      stream?.getTracks().forEach((x) => x.stop())
    }
  }, [fps, dropFrame, readText])

  return (
    <>
      <div className="scan">
        <video ref={video} muted playsInline />
        <span className="scan-frame" style={{ insetInlineStart: `${FRAME.x * 100}%`, insetBlockStart: `${FRAME.y * 100}%`, inlineSize: `${FRAME.w * 100}%`, blockSize: `${FRAME.h * 100}%` }} aria-hidden />
      </div>
      <p className="scan-seen" aria-live="off">{seen || '––:––:––:––'}</p>
      {error ? <p className="hint" role="alert">{error}</p> : standing ? <p className="hint">{t('tcScanStanding', { tc: seen })}</p> : <p className="muted">{t('tcScanAim')}</p>}
    </>
  )
}
