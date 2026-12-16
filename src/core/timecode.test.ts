import { describe, expect, it } from 'vitest'
import { framesPerDay, parseTimecode, timecodeOffsets, timecodeToFrames } from './timecode'

describe('parseTimecode', () => {
  it('liest verschiedene Trenner und OCR-Fehler', () => {
    expect(parseTimecode('TC 10:20:30:12', 25)).toEqual({ h: 10, m: 20, s: 30, f: 12 })
    expect(parseTimecode('10.20.30.12', 25)).toEqual({ h: 10, m: 20, s: 30, f: 12 })
    expect(parseTimecode('1O:2O:3O:l2', 25)).toEqual({ h: 10, m: 20, s: 30, f: 12 })
  })
  it('lehnt Unmögliches ab', () => {
    expect(parseTimecode('10:20:30:25', 25)).toBeNull()
    expect(parseTimecode('25:00:00:00', 25)).toBeNull()
    expect(parseTimecode('kein Code', 25)).toBeNull()
  })
})

describe('timecodeToFrames', () => {
  it('zählt Non-Drop', () => {
    expect(timecodeToFrames({ h: 0, m: 1, s: 0, f: 0 }, 25)).toBe(1500)
  })
  it('Drop-Frame lässt Bilder aus und endet am Tagesende', () => {
    expect(timecodeToFrames({ h: 0, m: 1, s: 0, f: 2 }, 29.97)).toBe(1800)
    expect(timecodeToFrames({ h: 23, m: 59, s: 59, f: 29 }, 29.97) + 1).toBe(framesPerDay(29.97))
  })
})

describe('timecodeOffsets', () => {
  const tc = (s: number, f: number) => ({ h: 1, m: 0, s, f })
  it('verrechnet die Handyuhr zwischen den Aufnahmen', () => {
    const r = timecodeOffsets([
      { cameraId: 'A', tc: tc(0, 0), fps: 25, capturedAtMs: 0 },
      // 10 s später gelesen, Kamera B zeigt 10 s + 3 Bilder: läuft 3 Bilder voraus
      { cameraId: 'B', tc: tc(10, 3), fps: 25, capturedAtMs: 10000 },
    ])
    expect(r[0].frames).toBe(0)
    expect(r[1].frames).toBe(3)
    expect(r[1].needsJam).toBe(true)
  })
  it('gleichlaufende Kameras brauchen kein Jammen', () => {
    const r = timecodeOffsets([
      { cameraId: 'A', tc: tc(0, 0), fps: 25, capturedAtMs: 0 },
      { cameraId: 'B', tc: tc(5, 0), fps: 25, capturedAtMs: 5000 },
    ])
    expect(r[1].needsJam).toBe(false)
  })
  it('wirft bei gemischter Bildrate', () => {
    expect(() =>
      timecodeOffsets([
        { cameraId: 'A', tc: tc(0, 0), fps: 25, capturedAtMs: 0 },
        { cameraId: 'B', tc: tc(0, 0), fps: 50, capturedAtMs: 0 },
      ]),
    ).toThrow()
  })
})
