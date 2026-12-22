import { describe, expect, it } from 'vitest'
import { framesPerDay, parseTimecode, settleTimecode, timecodeOffsets, timecodeToFrames, type TimecodeSample } from './timecode'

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
  it('rechnet 29,97 mit 30000/1001 Bildern je Sekunde', () => {
    // 1000 s später: 29970 Bilder, Zähler 00:16:40:00 in Drop-Frame-Zählung
    const later = 29970
    const shown = { h: 0, m: 16, s: 40, f: 0 }
    expect(timecodeToFrames(shown, 29.97)).toBe(later)
    const r = timecodeOffsets([
      { cameraId: 'A', tc: { h: 0, m: 0, s: 0, f: 0 }, fps: 29.97, capturedAtMs: 0 },
      { cameraId: 'B', tc: shown, fps: 29.97, capturedAtMs: 1_000_000 },
    ])
    expect(r[1].frames).toBe(0)
  })
  it('29,97 ohne Drop-Frame: kein scheinbarer Versatz über Minutenwechsel', () => {
    // 1000 s später: 29970 Bilder, durchgezählt 00:16:39:00
    const readings = [
      { cameraId: 'A', tc: { h: 0, m: 0, s: 0, f: 0 }, fps: 29.97, capturedAtMs: 0 },
      { cameraId: 'B', tc: { h: 0, m: 16, s: 39, f: 0 }, fps: 29.97, capturedAtMs: 1_000_000 },
    ]
    expect(timecodeOffsets(readings, 1, false)[1].frames).toBe(0)
    expect(timecodeOffsets(readings, 1, true)[1].needsJam).toBe(true)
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

describe('settleTimecode', () => {
  const at = (frame: number) => ({ h: 10, m: 0, s: Math.floor(frame / 25), f: frame % 25 })
  /** Alle 120 ms eine Lesung eines Zählers, der bei Bild `start` losläuft. */
  const running = (count: number, start = 100): TimecodeSample[] =>
    Array.from({ length: count }, (_, i) => ({ tc: at(start + Math.floor((i * 120 * 25) / 1000)), atMs: 5000 + i * 120 }))

  it('braucht mehrere passende Lesungen', () => {
    expect(settleTimecode([], 25).state).toBe('searching')
    expect(settleTimecode(running(3), 25).state).toBe('searching')
    expect(settleTimecode(running(5), 25).state).toBe('running')
  })
  it('lässt falsch gelesene Ziffern nicht durch', () => {
    const s = running(8)
    s[2] = { ...s[2], tc: { ...s[2].tc, h: 18 } }
    s[5] = { ...s[5], tc: { ...s[5].tc, f: 8 } }
    const r = settleTimecode(s, 25)
    expect(r.state).toBe('running')
    if (r.state !== 'running') return
    const frame = (r.sample.tc.s * 25 + r.sample.tc.f) - ((r.sample.atMs - 5000) * 25) / 1000
    expect(Math.abs(frame - 100)).toBeLessThanOrEqual(1)
    expect(r.sample.tc.h).toBe(10)
  })
  it('erkennt einen stehenden Zähler', () => {
    const s = Array.from({ length: 6 }, (_, i) => ({ tc: at(40), atMs: i * 120 }))
    expect(settleTimecode(s, 25).state).toBe('standing')
    expect(settleTimecode([...running(6), ...s.map((x) => ({ ...x, atMs: x.atMs + 6000 }))], 25).state).toBe('standing')
  })
  it('zusammenhanglose Lesungen ergeben nichts', () => {
    const s = [3, 900, 40, 555, 1200, 7, 640].map((f, i) => ({ tc: at(f), atMs: i * 120 }))
    expect(settleTimecode(s, 25).state).toBe('searching')
  })
})
