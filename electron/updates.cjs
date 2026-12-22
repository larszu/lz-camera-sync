// App updates in three separate steps: check, download, install. Each one is
// started by the operator; only the check also runs once at start.
//
// Two ways to install, decided by how this copy runs:
//  - auto:   Windows installer and Linux AppImage. electron-updater loads the
//            package, checks its SHA-512 and replaces the app on restart.
//  - manual: macOS (signed ad hoc, macOS accepts no self-update) and the
//            Windows portable. The app loads the package for exactly this
//            system, checks size and SHA-256 against what GitHub recorded at
//            upload, and opens it. The operator puts it in place.
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')

const REPO = 'larszu/lz-camera-sync'
const API = `https://api.github.com/repos/${REPO}/releases/latest`
const PAGE = `https://github.com/${REPO}/releases/latest`

const numbers = (v) => /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(v).trim())?.slice(1).map(Number)

function isNewer(candidate, installed) {
  const a = numbers(candidate)
  const b = numbers(installed)
  if (!a || !b) return false
  const i = a.findIndex((n, k) => n !== b[k])
  return i >= 0 && a[i] > b[i]
}

/** File name as electron-builder.js builds it, and how it gets installed. */
function packageFor(version, { platform, arch, env = {}, translated = false }) {
  if (platform === 'darwin') {
    // An Intel copy under Rosetta gets the native build.
    const a = translated ? 'arm64' : arch
    return a === 'arm64' || a === 'x64' ? { name: `LZ-Camera-Sync-${version}-${a}.dmg`, mode: 'manual' } : null
  }
  // Windows on ARM runs the x64 build.
  if (platform === 'win32') {
    return env.PORTABLE_EXECUTABLE_FILE
      ? { name: `LZ-Camera-Sync-Portable-${version}.exe`, mode: 'manual' }
      : { name: `LZ-Camera-Sync-Setup-${version}.exe`, mode: 'auto' }
  }
  if (platform === 'linux' && arch === 'x64') return { name: `LZ-Camera-Sync-${version}-x86_64.AppImage`, mode: env.APPIMAGE ? 'auto' : 'manual' }
  return null
}

/** What a GitHub release means for this computer. Throws on anything unexpected. */
function readRelease(data, system) {
  const tag = String(data?.tag_name ?? '')
  if (!numbers(tag) || data.draft || data.prerelease) throw new Error(`unexpected release "${tag}"`)
  const version = tag.replace(/^v/, '')
  const release = { version, date: data.published_at ?? '', notes: String(data.body ?? '').trim() }
  const want = packageFor(version, system)
  if (!want) return { ...release, reason: 'system' }
  const asset = (data.assets ?? []).find((a) => a.name === want.name)
  const sha256 = /^sha256:([0-9a-f]{64})$/.exec(asset?.digest ?? '')?.[1]
  const url = `https://github.com/${REPO}/releases/download/${tag}/${want.name}`
  if (!asset || !sha256 || asset.browser_download_url !== url) return { ...release, reason: 'package' }
  return { ...release, package: { ...want, url, size: asset.size, sha256 } }
}

const isOffline = (e) =>
  /ERR_(INTERNET_DISCONNECTED|NAME_NOT_RESOLVED|NETWORK_CHANGED|ADDRESS_UNREACHABLE|CONNECTION_\w+|TIMED_OUT|PROXY_CONNECTION_FAILED)|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ENETUNREACH|EHOSTUNREACH|ETIMEDOUT|TimeoutError/.test(
    `${e?.name} ${e?.code} ${e?.message} ${e?.cause?.code}`,
  )

async function sha256Of(file) {
  const hash = createHash('sha256')
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}

/** Loads into a .part file; only a complete, matching package gets its name. */
async function downloadPackage(pkg, folder, { fetch, signal, onProgress = () => {} }) {
  await fs.promises.mkdir(folder, { recursive: true })
  const target = path.join(folder, pkg.name)
  if (fs.existsSync(target) && (await sha256Of(target)) === pkg.sha256) return target
  const part = `${target}.part`
  const hash = createHash('sha256')
  let done = 0
  let file
  try {
    const res = await fetch(pkg.url, { signal })
    if (!res.ok) throw new Error(`GitHub answered ${res.status}`)
    file = await fs.promises.open(part, 'w')
    for await (const chunk of res.body) {
      signal?.throwIfAborted()
      done += chunk.length
      if (done > pkg.size) break
      hash.update(chunk)
      await file.write(chunk)
      onProgress(Math.floor((done / pkg.size) * 100))
    }
    await file.close()
    file = undefined
    if (done !== pkg.size || hash.digest('hex') !== pkg.sha256) throw Object.assign(new Error('package does not match the release'), { code: 'MISMATCH' })
    await fs.promises.rename(part, target)
    return target
  } finally {
    await file?.close()
    await fs.promises.rm(part, { force: true })
  }
}

/**
 * One state object, sent to the window on every change:
 * idle | checking | current | available | loading | ready | offline | failed
 */
function createUpdates({ installed, system, packaged, folder, fetch, updater, openPackage, send }) {
  let state = { state: 'idle', installed, page: PAGE }
  let pkg = null
  let file = null
  let cancel = null
  const set = (next) => {
    state = { installed, page: PAGE, ...next }
    send(state)
    return state
  }
  const release = () => ({ version: state.version, date: state.date, notes: state.notes, mode: state.mode, size: state.size, reason: state.reason })
  const failure = (e, step) => ({ state: isOffline(e) ? 'offline' : 'failed', step, error: e?.code === 'MISMATCH' ? 'mismatch' : String(e?.message ?? e) })

  async function check() {
    if (['checking', 'loading', 'ready'].includes(state.state)) {
      send(state) // a reloaded window knows nothing yet
      return state
    }
    set({ state: 'checking' })
    try {
      const res = await fetch(API, { headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(15000) })
      if (!res.ok) throw new Error(`GitHub answered ${res.status}`)
      const { package: found, ...info } = readRelease(await res.json(), system)
      if (!isNewer(info.version, installed)) return set({ state: 'current' })
      pkg = packaged ? (found ?? null) : null
      return set({ state: 'available', ...info, mode: pkg?.mode, size: pkg?.size, reason: packaged ? info.reason : 'system' })
    } catch (e) {
      return set(failure(e, 'check'))
    }
  }

  async function loadAuto(version, signal, onProgress) {
    const { autoUpdater, CancellationToken } = updater()
    autoUpdater.autoDownload = false
    autoUpdater.autoInstallOnAppQuit = false
    // Failures arrive as rejections below; without a listener they would also throw.
    if (!autoUpdater.listenerCount('error')) autoUpdater.on('error', () => {})
    const found = await autoUpdater.checkForUpdates()
    if (found?.updateInfo.version !== version) throw new Error('package does not belong to this version')
    signal.throwIfAborted()
    const token = new CancellationToken()
    signal.addEventListener('abort', () => token.cancel())
    const progress = (p) => onProgress(Math.floor(p.percent))
    autoUpdater.on('download-progress', progress)
    try {
      await autoUpdater.downloadUpdate(token)
    } finally {
      autoUpdater.off('download-progress', progress)
    }
  }

  async function download() {
    if (!pkg || state.state === 'loading' || state.state === 'ready') return state
    const info = release()
    cancel = new AbortController()
    const { signal } = cancel
    let shown = 0
    const onProgress = (percent) => {
      if (percent === shown || signal.aborted) return
      shown = percent
      set({ state: 'loading', ...info, percent })
    }
    set({ state: 'loading', ...info, percent: 0 })
    try {
      if (pkg.mode === 'auto') await loadAuto(info.version, signal, onProgress)
      else file = await downloadPackage(pkg, folder, { fetch, signal, onProgress })
      return set({ state: 'ready', ...info, file: file ? path.basename(file) : undefined })
    } catch (e) {
      if (signal.aborted) return set({ state: 'available', ...info })
      return set({ ...info, ...failure(e, 'download') })
    } finally {
      cancel = null
    }
  }

  /** Auto: replaces the app and starts it again. Manual: opens the checked package. */
  async function install() {
    if (state.state !== 'ready') return state
    if (pkg.mode === 'auto') {
      updater().autoUpdater.quitAndInstall()
      return state
    }
    const info = release()
    const intact = await sha256Of(file).catch(() => '')
    if (intact !== pkg.sha256) return set({ ...info, ...failure(Object.assign(new Error(), { code: 'MISMATCH' }), 'download') })
    await openPackage(file)
    return state
  }

  return { check, download, install, cancel: () => cancel?.abort(), state: () => state }
}

module.exports = { createUpdates, downloadPackage, isNewer, isOffline, packageFor, readRelease, API, PAGE, REPO }
