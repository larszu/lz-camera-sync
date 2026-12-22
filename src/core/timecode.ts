// Timecode-Versatz zwischen Kameras (Issue #34).
// Reiner Rechenkern: Der Text kommt von der Texterkennung (ML Kit auf dem Handy)
// oder wird eingetippt; hier wird er toleriert gelesen und gegen die Handyuhr verankert.

export type Timecode = { h: number; m: number; s: number; f: number }

/** Nominale Zählrate (29.97 → 30, 59.94 → 60, 23.976 → 24). */
export function nominalFps(fps: number): number {
  return Math.round(fps)
}

/** Wirkliche Bilder pro Sekunde: 29.97 steht für 30000/1001. */
export function trueFps(fps: number): number {
  const n = nominalFps(fps)
  return Math.abs(fps - n) < 0.001 ? n : (n * 1000) / 1001
}

/** Ohne andere Angabe gilt 29.97 und 59.94 als Drop-Frame; an der Kamera ist das wählbar (Time Code Format DF/NDF). */
const isDropFrame = (fps: number) => Math.abs(fps - 29.97) < 0.01 || Math.abs(fps - 59.94) < 0.01

/** Typische OCR-Verwechslungen in Ziffern korrigieren. */
function fixDigits(text: string): string {
  return text
    .replace(/[OoQD]/g, '0')
    .replace(/[IiLl|!]/g, '1')
    .replace(/[Ss]/g, '5')
    .replace(/B/g, '8')
}

/**
 * Liest "HH:MM:SS:FF" (auch . ; , oder Leerzeichen als Trenner, OCR-Fehler toleriert).
 * Gibt null zurück, wenn keine vier Zahlengruppen gefunden werden oder Werte unmöglich sind.
 */
export function parseTimecode(text: string, fps: number): Timecode | null {
  const cleaned = fixDigits(text).replace(/[^0-9:;.,\s]/g, ' ')
  const m = cleaned.match(/(\d{1,2})\s*[:;.,\s]\s*(\d{2})\s*[:;.,\s]\s*(\d{2})\s*[:;.,\s]\s*(\d{2})/)
  if (!m) return null
  const [h, mi, s, f] = [m[1], m[2], m[3], m[4]].map(Number)
  if (h > 23 || mi > 59 || s > 59 || f >= nominalFps(fps)) return null
  return { h, m: mi, s, f }
}

export function formatTimecode(tc: Timecode, dropFrame = false): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(tc.h)}:${p(tc.m)}:${p(tc.s)}${dropFrame ? ';' : ':'}${p(tc.f)}`
}

/** Bildnummer seit 00:00:00:00 (bei Drop-Frame nach SMPTE-Regel). */
export function timecodeToFrames(tc: Timecode, fps: number, dropFrame = isDropFrame(fps)): number {
  const n = nominalFps(fps)
  const total = (tc.h * 3600 + tc.m * 60 + tc.s) * n + tc.f
  if (!dropFrame) return total
  const drop = n === 60 ? 4 : 2
  const totalMinutes = tc.h * 60 + tc.m
  return total - drop * (totalMinutes - Math.floor(totalMinutes / 10))
}

export function framesPerDay(fps: number, dropFrame = isDropFrame(fps)): number {
  const n = nominalFps(fps)
  if (!dropFrame) return n * 86400
  const drop = n === 60 ? 4 : 2
  return n * 86400 - drop * (1440 - 144)
}

export type TimecodeReading = {
  cameraId: string
  tc: Timecode
  fps: number
  /** Handyuhr beim Aufnehmen des Bilds (ms, z. B. Date.now()). */
  capturedAtMs: number
}

export type CameraOffset = {
  cameraId: string
  /** Versatz zur Bezugskamera in Bildern (positiv = läuft voraus). */
  frames: number
  seconds: number
  needsJam: boolean
}

/** Auf den Bereich −Tag/2 … +Tag/2 falten, damit Mitternacht kein Sprung wird. */
function wrap(frames: number, perDay: number): number {
  let x = ((frames % perDay) + perDay) % perDay
  if (x > perDay / 2) x -= perDay
  return x
}

/**
 * Timecode jeder Kamera auf einen gemeinsamen Zeitpunkt (die Handyuhr der Bezugsaufnahme)
 * zurückrechnen und den Versatz zur ersten Aufnahme bilden. Alle Aufnahmen müssen
 * dieselbe Bildrate haben.
 */
export function timecodeOffsets(readings: TimecodeReading[], thresholdFrames = 1, dropFrame?: boolean): CameraOffset[] {
  if (readings.length === 0) return []
  const fps = readings[0].fps
  if (readings.some((r) => r.fps !== fps)) throw new Error('Alle Aufnahmen brauchen dieselbe Bildrate.')
  const perDay = framesPerDay(fps, dropFrame)
  const rate = trueFps(fps)
  const anchor = (r: TimecodeReading) =>
    timecodeToFrames(r.tc, fps, dropFrame) - Math.round(((r.capturedAtMs - readings[0].capturedAtMs) / 1000) * rate)
  const base = anchor(readings[0])
  return readings.map((r) => {
    const frames = wrap(anchor(r) - base, perDay)
    return { cameraId: r.cameraId, frames, seconds: frames / rate, needsJam: Math.abs(frames) > thresholdFrames }
  })
}

export type TimecodeSample = { tc: Timecode; atMs: number }

export type ScanResult =
  | { state: 'searching' }
  /** Mehrere Lesungen passen zusammen; `sample` liegt in ihrer Mitte. */
  | { state: 'running'; sample: TimecodeSample }
  /** Der Zähler steht, z. B. „Rec Run“ ohne laufende Aufnahme: Ein Versatz sagt dann nichts. */
  | { state: 'standing'; sample: TimecodeSample }

const SCAN_WINDOW = 10
const SCAN_NEEDED = 4
const SCAN_SPAN_MS = 400

/**
 * Aus den letzten Lesungen einer laufenden Texterkennung eine verlässliche machen. Eine einzelne
 * kann falsch gelesen oder mitten im Bildwechsel aufgenommen sein; gezählt wird, was über
 * mindestens 0,4 s im Takt der Bildrate weiterläuft.
 */
export function settleTimecode(samples: TimecodeSample[], fps: number, dropFrame?: boolean): ScanResult {
  const last = samples.slice(-SCAN_WINDOW)
  const spans = (s: TimecodeSample[]) => s.length >= SCAN_NEEDED && s[s.length - 1].atMs - s[0].atMs >= SCAN_SPAN_MS
  const frames = last.map((s) => timecodeToFrames(s.tc, fps, dropFrame))

  const moved = frames.reduce((k, f, i) => (f !== frames[frames.length - 1] ? i : k), -1)
  const still = last.slice(moved + 1)
  if (spans(still)) return { state: 'standing', sample: still[still.length - 1] }

  const rate = trueFps(fps)
  const anchors = last.map((s, i) => frames[i] - ((s.atMs - last[0].atMs) / 1000) * rate)
  const median = [...anchors].sort((a, b) => a - b)[Math.floor(anchors.length / 2)]
  // Ein Bild Unschärfe beim Ablesen, bei hohen Bildraten etwa ein Bild des Displays.
  const tolerance = Math.max(1.5, rate * 0.04)
  const agreeing = last.map((sample, i) => ({ sample, off: Math.abs(anchors[i] - median) })).filter((x) => x.off <= tolerance)
  if (!spans(agreeing.map((x) => x.sample))) return { state: 'searching' }
  return { state: 'running', sample: agreeing.reduce((a, b) => (b.off < a.off ? b : a)).sample }
}
