// Timecode-Versatz zwischen Kameras (Issue #34).
// Reiner Rechenkern: Der Text kommt von der Texterkennung (ML Kit auf dem Handy)
// oder wird eingetippt; hier wird er toleriert gelesen und gegen die Handyuhr verankert.

export type Timecode = { h: number; m: number; s: number; f: number }

/** Nominale Zählrate (29.97 → 30, 59.94 → 60, 23.976 → 24). */
export function nominalFps(fps: number): number {
  return Math.round(fps)
}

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
export function timecodeToFrames(tc: Timecode, fps: number): number {
  const n = nominalFps(fps)
  const total = (tc.h * 3600 + tc.m * 60 + tc.s) * n + tc.f
  if (!isDropFrame(fps)) return total
  const drop = n === 60 ? 4 : 2
  const totalMinutes = tc.h * 60 + tc.m
  return total - drop * (totalMinutes - Math.floor(totalMinutes / 10))
}

export function framesPerDay(fps: number): number {
  const n = nominalFps(fps)
  if (!isDropFrame(fps)) return n * 86400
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
export function timecodeOffsets(readings: TimecodeReading[], thresholdFrames = 1): CameraOffset[] {
  if (readings.length === 0) return []
  const fps = readings[0].fps
  if (readings.some((r) => r.fps !== fps)) throw new Error('Alle Aufnahmen brauchen dieselbe Bildrate.')
  const perDay = framesPerDay(fps)
  const n = nominalFps(fps)
  const anchor = (r: TimecodeReading) =>
    timecodeToFrames(r.tc, fps) - Math.round(((r.capturedAtMs - readings[0].capturedAtMs) / 1000) * n)
  const base = anchor(readings[0])
  return readings.map((r) => {
    const frames = wrap(anchor(r) - base, perDay)
    return { cameraId: r.cameraId, frames, seconds: frames / n, needsJam: Math.abs(frames) > thresholdFrames }
  })
}
