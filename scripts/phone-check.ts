/**
 * The phone app against simulated cameras: the app runs in an emulator or
 * simulator, the cameras on this computer. Checks the native plugin through
 * the real web view bridge, and a back-up and a timecode scan on the screen.
 *
 *   npm run android:check               # debug APK installed, `adb` sees one device
 *   npm run ios:check -- <App.app> <simulator udid>
 */
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { SonySession, takeSnapshot, type StoredValue } from '../src/core'
import { SimulatedCamera } from '../src/core/simulator'
import { parseTimecode } from '../src/core/timecode'
import { servePtpIp, serveSsh } from './fake-server'

const [system, appPath, udid] = process.argv.slice(2)
const ios = system === 'ios'
if (!ios && system !== 'android') throw new Error('phone-check android | ios <App.app> <simulator udid>')

const APP = 'de.zumpelars.lzcamerasync'
/** This computer as the phone sees it. */
const HOST = ios ? '127.0.0.1' : '10.0.2.2'
const AGENT_PORT = 9334
const CDP_PORT = 9333
const adb = (...args: string[]) => execFileSync('adb', args, { encoding: 'utf8' })
const simctl = (...args: string[]) => execFileSync('xcrun', ['simctl', ...args], { encoding: 'utf8' })
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Runs JavaScript inside the app's page. */
interface Page {
  run<T>(js: string): Promise<T>
  close(): void
}

async function until<T>(what: string, fn: () => Promise<T | undefined | false | ''> | T | undefined | false | '', ms = 60_000): Promise<T> {
  const end = Date.now() + ms
  let last: unknown
  while (Date.now() < end) {
    try {
      const v = await fn()
      if (v) return v
    } catch (e) {
      last = e
    }
    await sleep(500)
  }
  throw new Error(`${what}: not within ${ms / 1000} s${last ? ` (${(last as Error).message})` : ''}`)
}

/** Android: over the web view's debug port (debug builds only). */
async function androidPage(): Promise<Page> {
  // An emulator counts as booted before its Wi-Fi is up; until then no camera can be reached.
  await until('Wi-Fi of the emulator', () => {
    const status = adb('shell', 'cmd', 'wifi', 'status')
    const address = adb('shell', 'ip', '-4', 'addr', 'show', 'wlan0')
    if (/^Wifi is connected/m.test(status) && address.includes('inet ')) return true
    throw new Error(`${status.slice(0, 200)} ${address}`.replace(/\s+/g, ' '))
  }, 120_000)
  adb('shell', 'am', 'force-stop', APP)
  adb('shell', 'pm', 'clear', APP)
  adb('shell', 'am', 'start', '-W', '-n', `${APP}/.MainActivity`)
  const socketName = await until('web view', () => /webview_devtools_remote_\d+/.exec(adb('shell', 'cat', '/proc/net/unix'))?.[0])
  adb('forward', `tcp:${CDP_PORT}`, `localabstract:${socketName}`)
  const target = await until('page', async () => {
    const list = (await (await fetch(`http://127.0.0.1:${CDP_PORT}/json`)).json()) as { type: string; url: string; webSocketDebuggerUrl: string }[]
    return list.find((t) => t.type === 'page' && t.url.startsWith('https://localhost'))
  })
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    ws.onopen = resolve
    ws.onerror = () => reject(new Error('debug port refused'))
  })
  const open = new Map<number, (m: { result?: { result?: { value?: unknown }; exceptionDetails?: { exception?: { description?: string }; text: string } } }) => void>()
  ws.onmessage = (e) => {
    const m = JSON.parse(String(e.data))
    open.get(m.id)?.(m)
    open.delete(m.id)
  }
  let id = 0
  return {
    async run<T>(js: string): Promise<T> {
      const m = await new Promise<Parameters<NonNullable<ReturnType<typeof open.get>>>[0]>((resolve) => {
        open.set(++id, resolve)
        ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression: `(async () => { ${js} })()`, awaitPromise: true, returnByValue: true } }))
      })
      const failed = m.result?.exceptionDetails
      if (failed) throw new Error(failed.exception?.description ?? failed.text)
      return m.result?.result?.value as T
    },
    close: () => ws.close(),
  }
}

/** iOS has no such port. A copy of the app gets a script that takes its orders over the plugin's own TCP. */
async function iosPage(): Promise<Page> {
  const copy = 'dist-fake/ios/App.app'
  rmSync(copy, { recursive: true, force: true })
  cpSync(appPath, copy, { recursive: true })
  const index = `${copy}/public/index.html`
  const agent = `
    while (!window.lzHost) await new Promise((r) => setTimeout(r, 50))
    const id = await lzHost.tcp.open('127.0.0.1', ${AGENT_PORT})
    const send = (o) => lzHost.tcp.write(id, new TextEncoder().encode(JSON.stringify(o) + '\\n'))
    const text = new TextDecoder()
    let rest = ''
    for (;;) {
      rest += text.decode(await lzHost.tcp.read(id), { stream: true })
      const orders = rest.split('\\n')
      rest = orders.pop()
      for (const o of orders.map((x) => JSON.parse(x))) {
        new Function('return (async () => {' + o.js + '})()')().then(
          (value) => send({ id: o.id, value }),
          (e) => send({ id: o.id, error: String(e?.message ?? e) }),
        )
      }
    }`
  writeFileSync(index, readFileSync(index, 'utf8').replace('</body>', () => `<script type="module">${agent}</script></body>`))
  execFileSync('codesign', ['--force', '--sign', '-', '--preserve-metadata=entitlements', copy])

  const open = new Map<number, (m: { value?: unknown; error?: string }) => void>()
  let socket: net.Socket | undefined
  const server = net.createServer((s) => {
    socket = s
    let rest = ''
    s.setEncoding('utf8')
    s.on('error', () => {})
    s.on('data', (d) => {
      const answers = (rest + d).split('\n')
      rest = answers.pop()!
      for (const a of answers.map((x) => JSON.parse(x))) {
        open.get(a.id)?.(a)
        open.delete(a.id)
      }
    })
  })
  await new Promise<void>((r) => server.listen(AGENT_PORT, '127.0.0.1', r))
  simctl('uninstall', udid, APP)
  simctl('install', udid, copy)
  simctl('launch', udid, APP)
  await until('app', () => socket)
  let id = 0
  return {
    async run<T>(js: string): Promise<T> {
      const m = await new Promise<{ value?: unknown; error?: string }>((resolve) => {
        open.set(++id, resolve)
        socket!.write(JSON.stringify({ id, js }) + '\n')
      })
      if (m.error !== undefined) throw new Error(m.error)
      return m.value as T
    },
    close: () => {
      socket?.destroy()
      server.close()
    },
  }
}

let failures = 0
async function check(name: string, fn: () => Promise<unknown>) {
  try {
    await fn()
    console.log(`ok    ${name}`)
  } catch (e) {
    failures++
    console.log(`FAIL  ${name}\n      ${(e as Error).message}`)
  }
}
function equal(got: unknown, want: unknown) {
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`got ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`)
}
function matches(got: string, want: RegExp): RegExpExecArray {
  const m = want.exec(got)
  if (!m) throw new Error(`got "${got}", expected ${want}`)
  return m
}

// In Movie P: the back-up has to switch it to Movie M and back, so it also writes.
const camera = () => new SimulatedCamera({ serial: 'NET-FX3', overrides: { 0x500e: 0x00078050 } })
const plain = await servePtpIp(camera())
const ssh = {
  ed25519: { port: 2222, ...(await serveSsh(new SimulatedCamera({ serial: 'SSH-ED' }), 2222, 'ed25519')) },
  rsa: { port: 2223, ...(await serveSsh(new SimulatedCamera({ serial: 'SSH-RSA' }), 2223, 'rsa')) },
}

const app = ios ? await iosPage() : await androidPage()
await until('app on screen', () => app.run<boolean>(`return !!document.querySelector('.next, main, #root > *')`))

/** The message a rejected call ends with, or "resolved". */
const refusal = (call: string) => app.run<string>(`try { await ${call}; return 'resolved' } catch (e) { return e.message }`)
const sshOpen = (port: number, password: string, fingerprint = '') =>
  `lzHost.tcp.open('${HOST}', 15740, { ssh: { user: 'camera', password: '${password}', port: ${port}${fingerprint && `, fingerprint: '${fingerprint}'`} } })`

await check('the app has the phone host', async () => equal(await app.run(`return lzHost.platform`), 'capacitor'))
if (ios) {
  await check('only what iOS allows', async () => {
    equal(await app.run(`return [!!lzHost.usb, !!lzHost.discover, lzHost.tcp.noSsh]`), [false, false, true])
    matches(await refusal(`lzHost.tcp.open('${HOST}', 15740, { ssh: { user: 'a', password: 'b' } })`), /ssh-module-missing/)
  })
}
if (!ios) await check('USB: no camera, no error', async () => {
  const r = await app.run<{ devices: unknown[] }>(`return lzHost.usb.list()`)
  equal(r.devices, [])
  matches(await refusal(`lzHost.usb.open('/dev/bus/usb/001/009')`), /no longer connected/)
  matches(await refusal(`lzHost.usb.read('/dev/bus/usb/001/009')`), /not open/)
})
if (!ios) await check('search: no camera, no error', async () => equal(await app.run(`return lzHost.discover()`), []))
await check('a closed port says so', async () => matches(await refusal(`lzHost.tcp.open('${HOST}', 15999)`), /ECONNREFUSED/))
await check('closing ends a waiting read', async () =>
  matches(
    await app.run<string>(`
      const id = await lzHost.tcp.open('${HOST}', 15740)
      const waiting = lzHost.tcp.read(id).then(() => 'data', (e) => e.message)
      await lzHost.tcp.close(id)
      return waiting`),
    /closed/,
  ),
)
await check('logins are kept and forgotten', async () => {
  const login = { user: 'cam', password: 'gehe!m "ü"' }
  await app.run(`await lzHost.logins.set('cam:1', ${JSON.stringify(login)})`)
  equal(await app.run(`const l = await lzHost.logins.get('cam:1'); return [l.user, l.password]`), [login.user, login.password])
  if (!ios) {
    const file = adb('shell', 'run-as', APP, 'cat', 'shared_prefs/lz-camera-logins.xml')
    if (!file.includes('cam:1') || file.includes('gehe')) throw new Error('login missing or readable in the preferences file')
  }
  await app.run(`await lzHost.logins.remove('cam:1')`)
  equal(await app.run(`return lzHost.logins.get('cam:1')`), null)
})

for (const [type, { port, seen }] of ios ? [] : Object.entries(ssh)) {
  await check(`SSH (${type}): unknown and changed keys, wrong password, then two channels over one login`, async () => {
    const fp = matches(await refusal(sshOpen(port, 'camera')), /^ssh-fingerprint-unknown (SHA256:\S{43}) (\S{47})$/)
    matches(await refusal(sshOpen(port, 'camera', 'SHA256:not-this-one')), /^ssh-fingerprint-mismatch SHA256:/)
    matches(await refusal(sshOpen(port, 'wrong', fp[1])), /authentication methods failed/)
    equal(seen, { logins: 0, channels: 0 })
    // Init Command Request with an empty name; the simulator answers type 2 (Init Command Ack).
    const answer = await app.run<number[]>(`
      const a = await ${sshOpen(port, 'camera', fp[1])}
      const b = await ${sshOpen(port, 'camera', fp[2])}
      const hello = new Uint8Array(30); hello[0] = 30; hello[4] = 1; hello[26] = 0; hello[28] = 1
      await lzHost.tcp.write(a, hello)
      const got = await lzHost.tcp.read(a)
      await lzHost.tcp.write(b, hello)
      await lzHost.tcp.read(b)
      await lzHost.tcp.close(a); await lzHost.tcp.close(b)
      return [...got.slice(4, 8)]`)
    equal(answer, [2, 0, 0, 0])
    equal(seen, { logins: 1, channels: 2 })
  })
}

/** Draws a timecode the way a camera display shows it: light digits on dark. */
const DRAW = `const draw = (c, text) => {
  const g = c.getContext('2d')
  g.fillStyle = '#101418'; g.fillRect(0, 0, c.width, c.height)
  g.fillStyle = '#f2f2f2'; g.font = '700 ' + Math.round(c.width / 11) + 'px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'
  g.fillText(text, c.width / 2, c.height / 2)
}`

await check('text recognition on the device', async () => {
  const lines = await app.run<string[]>(`${DRAW}
    const c = Object.assign(document.createElement('canvas'), { width: 900, height: 300 })
    draw(c, '10:20:30:12')
    const jpeg = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9))
    const bytes = new Uint8Array(await jpeg.arrayBuffer())
    const lines = await lzHost.readText(bytes)
    const start = performance.now()
    await lzHost.readText(bytes)
    window.testReadMs = performance.now() - start
    return lines`)
  console.log(`      one picture takes ${Math.round(await app.run<number>(`return window.testReadMs`))} ms`)
  equal(lines.map((l) => parseTimecode(l, 25)), [{ h: 10, m: 20, s: 30, f: 12 }])
  matches(await refusal(`lzHost.readText(new Uint8Array([1, 2, 3]))`), /not a picture/)
})

const shot = (name: string) => {
  const file = `dist-fake/${system}/${name}.png`
  mkdirSync(`dist-fake/${system}`, { recursive: true })
  if (ios) simctl('io', udid, 'screenshot', file)
  else writeFileSync(file, execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 64e6 }))
}
const click = (label: RegExp) =>
  until(`button ${label}`, () =>
    app.run<boolean>(`
      const b = [...document.querySelectorAll('button, summary')].find((b) => !b.disabled && b.checkVisibility() && ${label}.test(b.textContent.trim()))
      b?.click()
      return !!b`), 20_000)

await check('on screen: connect over Wi-Fi and back up', async () => {
  await click(/^(Connect over Wi-Fi|Über WLAN verbinden)$/)
  if (!ios) await click(/^(Access Authentication on the camera|Zugriffsauthentifizierung an der Kamera)$/)
  await app.run(`
    const ip = document.querySelector('form.wifi input')
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(ip, '${HOST}')
    ip.dispatchEvent(new Event('input', { bubbles: true }))`)
  await app.run(`document.querySelector('form.wifi').requestSubmit()`)
  const stored = () => app.run<{ cameras: Record<string, unknown>; states: Record<string, string>; backups: Record<string, { values: StoredValue[] }> }>(`return JSON.parse(localStorage.getItem('lz-camera-sync/v1') ?? '{}')`)
  await until('camera in the app', async () => 'NET-FX3' in ((await stored()).cameras ?? {}))
  shot('connected')
  await click(/^(Back up now|Jetzt sichern)$/)
  await until('back-up', async () => (await stored()).states?.['NET-FX3'] === 'private')
  // The same camera read without a phone in between.
  const direct = new SonySession(camera())
  await direct.open()
  equal((await stored()).backups['NET-FX3'].values, (await takeSnapshot(direct, undefined, 'direct')).values)
  await sleep(1000)
  shot('backed-up')
})

await check('on screen: two timecodes scanned, 7 frames apart', async () => {
  // The page's camera is a canvas with a running timecode; reading it is the real text recognition.
  // Like a real one it says when each picture was taken. So the next picture is drawn only after the
  // page asked for it: an emulator shows pictures up to 0.1 s late, and never equally late.
  await app.run(`${DRAW}
    const c = Object.assign(document.createElement('canvas'), { width: 640, height: 360 })
    window.testOffset = 0
    let track, takenAt = 0
    const take = () => {
      takenAt = performance.now()
      const f = Math.floor(((performance.timeOrigin + takenAt) / 1000) * 25) + window.testOffset
      const p = (n) => String(n).padStart(2, '0')
      draw(c, [p(Math.floor(f / 90000) % 24), p(Math.floor(f / 1500) % 60), p(Math.floor(f / 25) % 60), p(f % 25)].join(':'))
      track.requestFrame()
    }
    // On the prototype: WebKit may drop navigator.mediaDevices, and with it what was set on it.
    MediaDevices.prototype.getUserMedia = async () => {
      const stream = c.captureStream(0)
      track = stream.getVideoTracks()[0]
      setTimeout(take)
      return stream
    }
    const next = HTMLVideoElement.prototype.requestVideoFrameCallback
    HTMLVideoElement.prototype.requestVideoFrameCallback = function (shown) {
      const again = setInterval(take, 1000)
      setTimeout(take, 40)
      return next.call(this, (now, meta) => {
        clearInterval(again)
        shown(now, { ...meta, captureTime: takenAt })
      })
    }`)
  const rows = () => app.run<{ text: string; offset: string }[]>(`return [...document.querySelectorAll('.timecode-panel tbody tr')].map((r) => ({ text: r.cells[2].querySelector('input').value, offset: r.cells[3].textContent }))`)
  await click(/^(Timecode check|Timecode prüfen)$/)
  // The connected camera comes first; the second row is not connected.
  const addCamera = () => app.run(`[...document.querySelectorAll('.timecode-panel button')].at(-1).click()`)
  await addCamera()
  await sleep(700)
  shot('scan')
  // What the scanner read and when, to tell a slow emulator from a wrong reading.
  await app.run(`window.testSeen = []; new MutationObserver(() => { const e = document.querySelector('.scan-seen'); if (e) window.testSeen.push([Math.round(performance.now()), e.textContent]) }).observe(document.body, { subtree: true, childList: true, characterData: true })`)
  // An emulator without a graphics card takes seconds per picture.
  const scanned = (what: string, row: number) =>
    until(what, async () => (await rows())[row]?.text && !(await app.run(`return !!document.querySelector('.scan')`)), 180_000).catch(async (e: Error) => {
      shot('scan-failed')
      throw new Error(`${e.message}; ${await app.run<string>(`return JSON.stringify([document.querySelector('.scan ~ [role=alert]')?.textContent, document.querySelector('.scan video')?.videoWidth, window.testSeen.slice(-30)])`)}`)
    })
  await scanned('first timecode', 0)
  await app.run(`window.testOffset = 7`)
  await addCamera()
  await scanned('second timecode', 1)
  shot('scanned')
  const [, second] = await rows()
  const frames = Number(matches(second.offset, /^\+(\d+) /)[1])
  // Whole frames are read at any moment within a frame: one to either side is exact.
  if (Math.abs(frames - 7) > 1) throw new Error(`offset ${frames}, expected 7`)
})

app.close()
plain.close()
for (const s of Object.values(ssh)) s.server.close()
console.log(failures ? `${failures} failed` : 'all passed')
process.exit(failures ? 1 : 0)
