/** A simulated FX3 on local ports: PTP/IP directly, or only through SSH as with Access Authentication. */
import net from 'node:net'
import ssh2 from 'ssh2'
import { PtpIpResponder } from '../src/core/ptpip-responder'
import { SimulatedCamera } from '../src/core/simulator'
import { ed25519HostKey } from './host-key.cjs'

const { Server, utils } = ssh2

type Stream = { write(b: Uint8Array): unknown; on(ev: 'data', cb: (b: Uint8Array) => void): unknown }

function serve(cam: SimulatedCamera, socket: Stream) {
  const responder = new PtpIpResponder(cam, (b) => socket.write(b))
  socket.on('data', (b) => responder.push(new Uint8Array(b)))
}

export function servePtpIp(cam: SimulatedCamera, port = 15740): Promise<net.Server> {
  const server = net.createServer((s) => {
    s.on('error', () => {})
    serve(cam, s)
  })
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)))
}

/** User "camera", password "camera"; keyboard-interactive and aes128-ctr only. */
export function serveSsh(cam: SimulatedCamera, port: number, keyType: 'ed25519' | 'rsa' = 'ed25519') {
  const hostKey = keyType === 'rsa' ? utils.generateKeyPairSync('rsa', { bits: 2048 }) : ed25519HostKey()
  const seen = { logins: 0, channels: 0 }
  const server = new Server({ hostKeys: [hostKey.private], algorithms: { cipher: ['aes128-ctr'] } }, (client) => {
    client
      .on('authentication', (ctx) => {
        if (ctx.method !== 'keyboard-interactive') return ctx.reject(['keyboard-interactive'])
        ctx.prompt([{ prompt: 'Password: ', echo: false }], (a) => (ctx.username === 'camera' && a[0] === 'camera' ? ctx.accept() : ctx.reject()))
      })
      .on('ready', () => {
        seen.logins++
        client.on('tcpip', (accept, reject, info) => {
          if (info.destPort !== 15740) return reject()
          seen.channels++
          serve(cam, accept())
        })
      })
      .on('error', () => {})
  })
  return new Promise<{ server: InstanceType<typeof Server>; seen: typeof seen }>((resolve) => server.listen(port, '127.0.0.1', () => resolve({ server, seen })))
}
