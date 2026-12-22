const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { EventEmitter } = require('node:events')
const { createUpdates, isNewer, packageFor, readRelease, REPO } = require('./updates.cjs')

const DATA = Buffer.from('new version '.repeat(5000))
const SHA = createHash('sha256').update(DATA).digest('hex')
const MAC = { platform: 'darwin', arch: 'arm64' }
const NSIS = { platform: 'win32', arch: 'x64', env: {} }

function release(over = {}) {
  const names = ['0.8.0-arm64.dmg', '0.8.0-x64.dmg', 'Setup-0.8.0.exe', 'Portable-0.8.0.exe', '0.8.0-x86_64.AppImage'].map((n) => `LZ-Camera-Sync-${n}`)
  const assets = names.map((name) => ({ name, size: DATA.length, digest: `sha256:${SHA}`, browser_download_url: `https://github.com/${REPO}/releases/download/v0.8.0/${name}`, ...over }))
  return { tag_name: 'v0.8.0', published_at: '2026-12-22T10:00:00Z', body: 'Changes', assets }
}

/** GitHub stand-in: release data from the API address, `file` from any other. */
function github({ data = release(), file = DATA, onChunk = () => {} } = {}) {
  const calls = []
  const fetch = async (url) => {
    calls.push(url)
    if (data instanceof Error) throw data
    if (url.startsWith('https://api.')) return { ok: true, json: async () => data }
    if (file instanceof Error) throw file
    return {
      ok: true,
      body: (async function* () {
        for (let i = 0; i < file.length; i += 7000) {
          onChunk(i)
          yield file.subarray(i, i + 7000)
        }
      })(),
    }
  }
  return { fetch, calls }
}

function setup(t, { system = MAC, installed = '0.7.0', packaged = true, updater, ...net } = {}) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'lz-updates-'))
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }))
  const states = []
  const opened = []
  const { fetch, calls } = github(net)
  const updates = createUpdates({ installed, system, packaged, folder, fetch, updater: () => updater, openPackage: async (f) => opened.push(f), send: (s) => states.push(s.state) })
  return { updates, folder, states, opened, calls }
}

test('versions compare as numbers', () => {
  assert.ok(isNewer('0.10.0', '0.9.0'))
  assert.ok(isNewer('1.0.0', '0.9.9'))
  assert.ok(!isNewer('0.9.0', '0.10.0'))
  assert.ok(!isNewer('0.9.0', '0.9.0'))
  assert.ok(!isNewer('nonsense', '0.9.0'))
})

test('every system gets its own package', () => {
  const name = (s) => packageFor('1.2.3', s)
  assert.deepEqual(name(MAC), { name: 'LZ-Camera-Sync-1.2.3-arm64.dmg', mode: 'manual' })
  assert.equal(name({ platform: 'darwin', arch: 'x64' }).name, 'LZ-Camera-Sync-1.2.3-x64.dmg')
  assert.equal(name({ platform: 'darwin', arch: 'x64', translated: true }).name, 'LZ-Camera-Sync-1.2.3-arm64.dmg')
  assert.deepEqual(name(NSIS), { name: 'LZ-Camera-Sync-Setup-1.2.3.exe', mode: 'auto' })
  assert.deepEqual(name({ ...NSIS, env: { PORTABLE_EXECUTABLE_FILE: 'x' } }), { name: 'LZ-Camera-Sync-Portable-1.2.3.exe', mode: 'manual' })
  assert.equal(name({ platform: 'linux', arch: 'x64', env: { APPIMAGE: 'x' } }).mode, 'auto')
  assert.equal(name({ platform: 'linux', arch: 'arm64' }), null)
})

test('a package without proof is not offered', () => {
  assert.ok(readRelease(release(), MAC).package)
  for (const over of [{ digest: null }, { digest: 'md5:1' }, { browser_download_url: 'https://example.com/x.dmg' }, { name: 'other.dmg' }]) {
    const r = readRelease(release(over), MAC)
    assert.equal(r.package, undefined)
    assert.equal(r.reason, 'package')
  }
  assert.throws(() => readRelease({ ...release(), prerelease: true }, MAC))
})

test('checking tells the state and downloads nothing', async (t) => {
  const a = setup(t)
  const s = await a.updates.check()
  assert.deepEqual([s.state, s.version, s.notes, s.mode], ['available', '0.8.0', 'Changes', 'manual'])
  assert.equal(a.calls.length, 1)
  assert.deepEqual(fs.readdirSync(a.folder), [])
  assert.equal((await setup(t, { installed: '0.8.0' }).updates.check()).state, 'current')
  assert.equal((await setup(t, { data: Object.assign(new Error('fetch failed'), { cause: { code: 'ENOTFOUND' } }) }).updates.check()).state, 'offline')
  assert.equal((await setup(t, { data: { message: 'rate limit' } }).updates.check()).state, 'failed')
})

test('a copy that is not packaged is never replaced', async (t) => {
  const { updates, calls } = setup(t, { packaged: false })
  assert.equal((await updates.check()).reason, 'system')
  assert.equal((await updates.download()).state, 'available')
  assert.equal(calls.length, 1)
})

test('manual: download, verify, open — three calls', async (t) => {
  const { updates, folder, opened, states } = setup(t)
  assert.equal((await updates.install()).state, 'idle')
  await updates.check()
  assert.equal((await updates.install()).state, 'available')
  const s = await updates.download()
  assert.deepEqual([s.state, s.file], ['ready', 'LZ-Camera-Sync-0.8.0-arm64.dmg'])
  assert.deepEqual(opened, [])
  assert.deepEqual(fs.readdirSync(folder), ['LZ-Camera-Sync-0.8.0-arm64.dmg'])
  assert.ok(states.includes('loading'))
  await updates.install()
  assert.equal(opened.length, 1)
})

test('a reloaded window learns that a package is ready', async (t) => {
  const { updates, states, calls } = setup(t)
  await updates.check()
  await updates.download()
  const [seen, asked] = [states.length, calls.length]
  await updates.check()
  assert.deepEqual(states.slice(seen), ['ready'])
  assert.equal(calls.length, asked)
})

test('a wrong or cut-off file is thrown away', async (t) => {
  const changed = Buffer.from(DATA)
  changed[0] ^= 1
  for (const file of [changed, DATA.subarray(1), Buffer.concat([DATA, Buffer.from('x')])]) {
    const { updates, folder } = setup(t, { file })
    await updates.check()
    const s = await updates.download()
    assert.deepEqual([s.state, s.error], ['failed', 'mismatch'])
    assert.deepEqual(fs.readdirSync(folder), [])
  }
})

test('a file changed after the download is not opened', async (t) => {
  const { updates, folder, opened } = setup(t)
  await updates.check()
  await updates.download()
  fs.writeFileSync(path.join(folder, 'LZ-Camera-Sync-0.8.0-arm64.dmg'), 'changed')
  assert.equal((await updates.install()).error, 'mismatch')
  assert.deepEqual(opened, [])
})

test('cancelling and losing the connection leave nothing behind and can be repeated', async (t) => {
  let stop = () => {}
  const a = setup(t, { onChunk: (i) => i > 0 && stop() })
  await a.updates.check()
  stop = () => a.updates.cancel()
  assert.equal((await a.updates.download()).state, 'available')
  assert.deepEqual(fs.readdirSync(a.folder), [])
  stop = () => {}
  assert.equal((await a.updates.download()).state, 'ready')

  const b = setup(t, { file: Object.assign(new Error('x'), { code: 'ECONNRESET' }) })
  await b.updates.check()
  const s = await b.updates.download()
  assert.deepEqual([s.state, s.step, s.version], ['offline', 'download', '0.8.0'])
})

function fakeUpdater(version, downloadUpdate = async () => {}) {
  const autoUpdater = Object.assign(new EventEmitter(), {
    autoDownload: true,
    autoInstallOnAppQuit: true,
    installs: 0,
    checkForUpdates: async () => ({ updateInfo: { version } }),
    downloadUpdate: (token) => downloadUpdate(autoUpdater, token),
    quitAndInstall: () => autoUpdater.installs++,
  })
  return { autoUpdater, CancellationToken: class extends EventEmitter { cancel() { this.emit('cancel') } } }
}

test('auto: electron-updater loads only when asked and installs only when asked', async (t) => {
  const updater = fakeUpdater('0.8.0', async (u) => u.emit('download-progress', { percent: 41.7 }))
  const { updates, states } = setup(t, { system: NSIS, updater })
  await updates.check()
  assert.deepEqual(states, ['checking', 'available'])
  assert.equal((await updates.download()).state, 'ready')
  assert.deepEqual([updater.autoUpdater.autoDownload, updater.autoUpdater.autoInstallOnAppQuit, updater.autoUpdater.installs], [false, false, 0])
  await updates.install()
  assert.equal(updater.autoUpdater.installs, 1)
})

test('auto: another version than the announced one is refused, errors are shown', async (t) => {
  const a = setup(t, { system: NSIS, updater: fakeUpdater('0.9.0') })
  await a.updates.check()
  assert.equal((await a.updates.download()).state, 'failed')
  const b = setup(t, { system: NSIS, updater: fakeUpdater('0.8.0', async () => { throw new Error('sha512 checksum mismatch') }) })
  await b.updates.check()
  const s = await b.updates.download()
  assert.deepEqual([s.state, s.error], ['failed', 'sha512 checksum mismatch'])
  assert.equal((await b.updates.install()).state, 'failed')
})

test('auto: cancel reaches electron-updater', async (t) => {
  const updater = fakeUpdater('0.8.0', (_u, token) => new Promise((_r, reject) => token.on('cancel', () => reject(new Error('cancelled')))))
  const { updates } = setup(t, { system: NSIS, updater })
  await updates.check()
  const running = updates.download()
  await new Promise((r) => setTimeout(r, 20))
  updates.cancel()
  assert.equal((await running).state, 'available')
})

test('package names match electron-builder.js', async () => {
  const { default: config } = await import('../electron-builder.js')
  assert.equal(config.mac.artifactName, 'LZ-Camera-Sync-${version}-${arch}.${ext}')
  assert.equal(config.nsis.artifactName, 'LZ-Camera-Sync-Setup-${version}.${ext}')
  assert.equal(config.portable.artifactName, 'LZ-Camera-Sync-Portable-${version}.${ext}')
  assert.equal(config.linux.artifactName, 'LZ-Camera-Sync-${version}-${arch}.${ext}')
})
