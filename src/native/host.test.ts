import { describe, expect, it } from 'vitest'
import { PtpIpResponder } from '../core/ptpip-responder'
import { PtpIpTransport, SimulatedCamera, SonySession } from '../core'
import { fromBase64, phoneHost, toBase64, type LzHostPlugin } from './host'

/** The plugin's TCP half with a simulated camera behind it; anything else would be a mistake here. */
function fakePlugin(camera: SimulatedCamera) {
  const lines = new Map<string, { chunks: string[]; waiting: ((v: { data: string }) => void)[]; responder: PtpIpResponder }>()
  const opened: unknown[] = []
  const plugin = {
    async tcpOpen(o: unknown) {
      opened.push(o)
      const id = `tcp${lines.size + 1}`
      const line = {
        chunks: [] as string[],
        waiting: [] as ((v: { data: string }) => void)[],
        responder: new PtpIpResponder(camera, (b) => {
          const w = line.waiting.shift()
          if (w) w({ data: toBase64(b) })
          else line.chunks.push(toBase64(b))
        }),
      }
      lines.set(id, line)
      return { id }
    },
    async tcpWrite(o: { id: string; data: string }) {
      lines.get(o.id)!.responder.push(fromBase64(o.data))
    },
    tcpRead(o: { id: string }) {
      const line = lines.get(o.id)!
      const data = line.chunks.shift()
      return data !== undefined ? Promise.resolve({ data }) : new Promise<{ data: string }>((r) => line.waiting.push(r))
    },
    async tcpClose(o: { id: string }) {
      lines.delete(o.id)
    },
  }
  return { plugin: plugin as unknown as LzHostPlugin, opened, lines }
}

describe('base64 over the bridge', () => {
  it('returns every byte, also in long data', () => {
    const all = Uint8Array.from({ length: 100_000 }, (_, i) => (i * 7) & 255)
    expect(fromBase64(toBase64(all))).toEqual(all)
    expect(toBase64(new Uint8Array())).toBe('')
    expect(fromBase64('')).toEqual(new Uint8Array())
  })
})

describe('phone host', () => {
  it('carries a whole camera session', async () => {
    const { plugin, opened, lines } = fakePlugin(new SimulatedCamera({ serial: 'PHONE-1' }))
    const tcp = phoneHost(plugin, 'android').tcp!
    const ssh = { user: 'cam', password: 'secret', fingerprint: 'SHA256:x' }
    const open = async () => {
      const id = await tcp.open('192.0.2.7', 15740, { ssh })
      return { write: (b: Uint8Array) => tcp.write(id, b), read: () => tcp.read(id), close: () => tcp.close(id) }
    }
    const session = new SonySession(await PtpIpTransport.connect(open, new Uint8Array(16)))
    expect((await session.open()).serialNumber).toBe('PHONE-1')
    expect((await session.readAll()).length).toBeGreaterThan(5)
    expect(opened).toEqual([
      { host: '192.0.2.7', port: 15740, ssh },
      { host: '192.0.2.7', port: 15740, ssh },
    ])
    await session.close()
    expect(lines.size).toBe(0)
  })

  it('offers on iOS only what iOS allows', () => {
    const ios = phoneHost({} as LzHostPlugin, 'ios')
    expect(ios.usb).toBeUndefined()
    expect(ios.discover).toBeUndefined()
    expect(ios.tcp && ios.logins && ios.readText && ios.saveFile).toBeTruthy()
    expect(phoneHost({} as LzHostPlugin, 'android').usb).toBeDefined()
  })

  it('a camera without a stored login gives null', async () => {
    const host = phoneHost({ loginGet: async () => ({}) } as unknown as LzHostPlugin, 'android')
    expect(await host.logins!.get('cam:1')).toBeNull()
  })
})
