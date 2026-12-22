import { describe, expect, it } from 'vitest'
import { compareScene, defaultPick, SimulatedCamera, SonySession } from '../core'
import { recallScene, saveScene, undoScene } from './actions'
import { getData, getLive, setLive } from './store'

async function connect(serial: string, overrides: Record<number, number>) {
  const sim = new SimulatedCamera({ serial, overrides })
  const session = new SonySession(sim)
  session.settleMs = 0
  await session.open()
  const props = await session.readAll()
  setLive((l) => [...l, { serial, transport: 'sim', address: serial, session, props }])
  return sim
}

const live = (serial: string) => getLive().find((l) => l.serial === serial)!

describe('scene recall and undo', () => {
  it('an undo the camera refuses in part can be repeated', async () => {
    await connect('A', { 0xd20f: 4300, 0xd23f: 8 })
    const b = await connect('B', { 0xd23f: 2 })
    const id = await saveScene('A', 'Stage')
    const scene = getData().scenes!.find((s) => s.id === id)!
    await recallScene('B', scene, defaultPick(compareScene(live('B').props, scene)))
    expect([b.props.get(0xd20f)!.current, b.props.get(0xd23f)!.current]).toEqual([4300, 8])
    expect(live('B').sceneUndo).toHaveLength(2)

    b.props.get(0xd20f)!.writable = false
    await undoScene('B')
    expect([b.props.get(0xd20f)!.current, b.props.get(0xd23f)!.current]).toEqual([4300, 2])
    expect(live('B').sceneUndo).toHaveLength(2)

    b.props.get(0xd20f)!.writable = true
    await undoScene('B')
    expect(b.props.get(0xd20f)!.current).toBe(5600)
    expect(live('B').sceneUndo).toBeUndefined()
    expect(live('B').busy).toBeUndefined()
  })
})
