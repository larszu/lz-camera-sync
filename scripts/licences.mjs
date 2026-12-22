/**
 * Vite plugin: dist/licences.txt with the licence texts of what the app ships –
 * the packages in the bundle, the ones electron-builder packs next to it, and
 * the libraries of the Android app (scripts/android-licences.mjs). The menu
 * shows the file. A package without a licence text stops the build.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const json = (dir) => JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))

/** Production packages as npm installed them: folder of each, nested copies included. */
export function shippedPackages(start = root) {
  const found = new Set()
  const visit = (dir) => {
    const { dependencies, optionalDependencies } = json(dir)
    for (const name of Object.keys({ ...dependencies, ...optionalDependencies })) {
      let at = dir
      while (!existsSync(join(at, 'node_modules', name, 'package.json')) && at !== join(at, '..')) at = join(at, '..')
      const hit = join(at, 'node_modules', name)
      // Optional packages for another system are not installed and not packed.
      if (!existsSync(join(hit, 'package.json')) || found.has(hit)) continue
      found.add(hit)
      visit(hit)
    }
  }
  visit(start)
  return found
}

/** Folder of the package a bundled module belongs to. */
export function packageOf(id) {
  const m = /^(.*[\\/]node_modules[\\/](?:@[^\\/]+[\\/])?[^\\/]+)[\\/]/.exec(id.replace(/^\0/, ''))
  return m?.[1]
}

const heading = (p) => `${p.name} ${p.version}${p.license ? ` (${p.license})` : ''}`

export function licenceText(dir) {
  const p = json(dir)
  // Below the package too: `usb` carries libusb, an LGPL library with a text of its own.
  const files = readdirSync(dir, { recursive: true }).filter((f) => /(^|[\\/])(licen[cs]e|copying|notice)(\.(md|txt))?$/i.test(f) && !/(^|[\\/])node_modules[\\/]/.test(f)).sort()
  if (files.length) return `${heading(p)}\n\n${files.map((f) => readFileSync(join(dir, f), 'utf8').trim()).join('\n\n')}`
  // A few packages keep the text at the end of their README.
  const readme = readdirSync(dir).find((f) => /^readme/i.test(f))
  const part = readme && /^#+\s*licen[cs]e\b[\s\S]*$/im.exec(readFileSync(join(dir, readme), 'utf8'))?.[0]
  if (part && /permission is hereby granted|redistribution and use/i.test(part)) return `${heading(p)}\n\n${part.trim()}`
  const own = join(root, 'licences', `${p.name.replace('/', '-')}.txt`)
  if (existsSync(own)) return `${heading(p)}\n\n${readFileSync(own, 'utf8').trim()}`
  throw new Error(`licences: ${p.name} brings no licence text`)
}

const rule = `\n\n${'='.repeat(76)}\n`

export function licences() {
  return {
    name: 'lz-licences',
    apply: 'build',
    generateBundle() {
      const dirs = shippedPackages()
      for (const id of this.getModuleIds()) {
        const dir = packageOf(id)
        // lz-host is ours; Vite and Rolldown leave their module loader in the bundle.
        if (dir && !dir.endsWith('lz-host')) dirs.add(dir)
      }
      dirs.add(join(root, 'node_modules/rolldown'))
      const texts = [...dirs].map(licenceText).sort((a, b) => a.localeCompare(b, 'en'))
      const android = readFileSync(join(root, 'licences/android.txt'), 'utf8')
      this.emitFile({
        type: 'asset',
        fileName: 'licences.txt',
        // The mark tells a browser that opens the file from disk that it is UTF-8.
        source: `\ufeffLZ Camera Sync contains the following third-party components.${rule}${[...new Set(texts)].join(rule)}${rule}ONLY IN THE ANDROID APP\n\n${android}`,
      })
    },
  }
}
