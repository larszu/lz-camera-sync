import { describe, expect, it } from 'vitest'
import { apply, compareScene, defaultPick, encodeScene, parseScene, pickFrom, reportOk, sceneFrom, undoValues, SimulatedCamera, SonySession, type Scene } from './index'

async function camera(overrides: Record<number, number> = {}, manualValues?: Record<number, number>) {
  const sim = new SimulatedCamera({ serial: 'SIM-4711', overrides, manualValues })
  const s = new SonySession(sim)
  s.settleMs = 0
  await s.open()
  return { sim, s }
}

async function scene(overrides: Record<number, number> = {}): Promise<Scene> {
  const { s } = await camera(overrides)
  return sceneFrom(await s.readAll(), s.info, 'Stage left', 'id1')
}

const state = (rows: ReturnType<typeof compareScene>, code: number) => rows.find((r) => r.code === code)?.state

describe('scene file', () => {
  it('comes back as it was saved', async () => {
    const a = await scene({ 0xd23f: 8, 0xd20f: 4300 })
    expect(parseScene(encodeScene(a), 'id1')).toEqual(a)
  })

  it('names no camera body', async () => {
    expect(encodeScene(await scene())).not.toContain('SIM-4711')
  })

  it('carries no lens position, clock or buttons', async () => {
    const file = JSON.parse(encodeScene(await scene()))
    const codes = file.values.map((v: { code: string }) => v.code)
    expect(codes).not.toContain('0xD214')
    file.values.push({ code: '0xD214', dataType: 6, value: 1 }, { code: '0xD2C8', dataType: 4, value: 2 })
    const back = parseScene(JSON.stringify(file), 'x').values.map((v) => v.code)
    expect(back).not.toContain(0xd214)
    expect(back).not.toContain(0xd2c8)
  })

  it('refuses what it cannot trust', async () => {
    const good = JSON.parse(encodeScene(await scene()))
    const reason = (text: string) => {
      try {
        parseScene(text, 'x')
        return 'accepted'
      } catch (e) {
        return (e as { reason: string }).reason
      }
    }
    expect(reason('hello')).toBe('notAScene')
    expect(reason('null')).toBe('notAScene')
    expect(reason(JSON.stringify({ version: 1, setups: [] }))).toBe('notAScene')
    expect(reason(JSON.stringify({ ...good, version: 2 }))).toBe('version')
    for (const v of [{ code: 'D20F', dataType: 4, value: 1 }, { code: '0xD20F', dataType: 4, value: '5600' }, { code: '0xD20F', dataType: 4, value: 1.5 }, { code: '0xD20F', dataType: 99, value: 1 }, null])
      expect(reason(JSON.stringify({ ...good, values: [v] }))).toBe('damaged')
    expect(reason(JSON.stringify({ ...good, values: [good.values[0], good.values[0]] }))).toBe('damaged')
  })
})

describe('compare and recall', () => {
  it('tells same, different, locked, not offered and missing apart', async () => {
    const a = await scene({ 0xd20f: 4300, 0xd21e: 3200 })
    a.values.push({ code: 0xd201, dataType: 2, value: 1 })
    a.values.find((v) => v.code === 0xd23f)!.value = 99
    const { s } = await camera({ 0x500e: 0x00078050 }) // Movie P locks ISO
    const rows = compareScene(await s.readAll(), a)
    expect(state(rows, 0xd241)).toBe('same')
    expect(state(rows, 0xd20f)).toBe('differs')
    expect(state(rows, 0xd21e)).toBe('locked')
    expect(state(rows, 0xd23f)).toBe('notOffered')
    expect(state(rows, 0xd201)).toBe('missing')
    // Shutter and aperture read the same, but in P they are not those of the scene's M.
    expect(defaultPick(rows)).toEqual(new Set([0x500e, 0x5007, 0xd20d, 0xd20f, 0xd21e]))
  })

  it('a value outside the range of this camera is not offered', async () => {
    const a = await scene()
    a.values.find((v) => v.code === 0xd20f)!.value = 12000
    const { s } = await camera()
    expect(state(compareScene(await s.readAll(), a), 0xd20f)).toBe('notOffered')
  })

  it('recalls everything, locked values included, onto another camera', async () => {
    const a = await scene({ 0xd23f: 8, 0xd20f: 4300, 0xd21e: 3200 })
    const { s } = await camera({ 0x500e: 0x00078050 })
    const report = await apply(s, pickFrom(a, defaultPick(compareScene(await s.readAll(), a))))
    expect(reportOk(report)).toBe(true)
    expect(compareScene(await s.readAll(), a).filter((r) => r.state !== 'same')).toEqual([])
  })

  it('recalls only the picked values and can be undone', async () => {
    const a = await scene({ 0xd23f: 8, 0xd20f: 4300 })
    const { s } = await camera({ 0xd23f: 2 })
    const report = await apply(s, pickFrom(a, new Set([0xd20f])))
    const now = new Map((await s.readAll()).map((p) => [p.code, p.current]))
    expect([now.get(0xd20f), now.get(0xd23f)]).toEqual([4300, 2])
    await apply(s, undoValues(report))
    expect((await s.readAll()).find((p) => p.code === 0xd20f)!.current).toBe(5600)
  })

  it('undo also brings back values the old exposure mode locks', async () => {
    const a = await scene({ 0xd21e: 800 })
    const { s } = await camera({ 0x500e: 0x00078050, 0xd21e: 3200 })
    const before = await s.readAll()
    const report = await apply(s, pickFrom(a, defaultPick(compareScene(before, a))))
    expect(report.applied.map((x) => x.code)).toEqual([0x500e, 0xd21e])
    expect(reportOk(await apply(s, undoValues(report)))).toBe(true)
    const now = new Map((await s.readAll()).map((p) => [p.code, p.current]))
    expect([now.get(0x500e), now.get(0xd21e)]).toEqual([0x00078050, 3200])
  })
  describe('a camera in P with its own values for M', () => {
    const SHUTTER = 0xd20d
    const S50 = 0x00010032, S250 = 0x000100fa, S100 = 0x00010064
    const inP = () => camera({ 0x500e: 0x00078050, [SHUTTER]: S250, 0xd21e: 6400 }, { [SHUTTER]: S50, 0xd21e: 800 })
    const manual = async (s: SonySession) => {
      await s.set(0x500e, 0x00078053)
      const now = new Map((await s.readAll()).map((p) => [p.code, p.current]))
      return [now.get(SHUTTER), now.get(0xd21e)]
    }

    it('undo gives M its own values back, not those of the automatic', async () => {
      const a = await scene({ [SHUTTER]: S100, 0xd21e: 3200 })
      const { s } = await inP()
      const report = await apply(s, pickFrom(a, defaultPick(compareScene(await s.readAll(), a))))
      expect(reportOk(await apply(s, undoValues(report)))).toBe(true)
      const now = new Map((await s.readAll()).map((p) => [p.code, p.current]))
      expect([now.get(0x500e), now.get(SHUTTER), now.get(0xd21e)]).toEqual([0x00078050, S250, 6400])
      expect(await manual(s)).toEqual([S50, 800])
    })

    it('a mode refused at first is followed by a fresh read', async () => {
      const a = await scene({ [SHUTTER]: S250, 0xd21e: 6400 })
      const { s } = await inP()
      const set = s.set.bind(s)
      let refused = false
      s.set = async (code, ...rest) => {
        if (code === 0x500e && !refused) {
          refused = true
          throw new Error('busy')
        }
        return set(code, ...rest)
      }
      expect(reportOk(await apply(s, pickFrom(a, defaultPick(compareScene(await s.readAll(), a)))))).toBe(true)
      expect(compareScene(await s.readAll(), a).filter((r) => r.state !== 'same')).toEqual([])
    })

    it('a value the automatic happens to show is still written into M', async () => {
      const a = await scene({ [SHUTTER]: S250, 0xd21e: 6400 })
      const { s } = await inP()
      const rows = compareScene(await s.readAll(), a)
      expect([state(rows, SHUTTER), state(rows, 0xd21e)]).toEqual(['locked', 'locked'])
      expect(reportOk(await apply(s, pickFrom(a, defaultPick(rows))))).toBe(true)
      expect(compareScene(await s.readAll(), a).filter((r) => r.state !== 'same')).toEqual([])
    })
  })
})
