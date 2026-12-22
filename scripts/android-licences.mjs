/**
 * Licence texts of everything the Android app carries besides the npm packages
 * → licences/android.txt, which scripts/licences.mjs puts into every build.
 *
 *   node scripts/android-licences.mjs                 write the file (needs the network and `unzip`)
 *   node scripts/android-licences.mjs --check <file>  compare with the output of
 *     ./gradlew :app:dependencies --configuration debugRuntimeClasspath
 *
 * The first follows the POMs from Google's Maven and Maven Central; the second
 * runs in CI and before a release and fails when the APK holds a library that
 * the file does not name.
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const OUT = new URL('../licences/android.txt', import.meta.url)
const REPOS = ['https://dl.google.com/dl/android/maven2/', 'https://repo1.maven.org/maven2/']

/** group:name of every library in Gradle's dependency tree; our own modules are "project :…". */
export function librariesIn(tree) {
  const found = new Set()
  for (const line of tree.split('\n')) {
    const m = /^[|+\\ -]*--- ([\w.-]+):([\w.-]+)(?::| ->)/.exec(line)
    // A BOM only pins versions, there is nothing of it in the app.
    if (m && !m[2].endsWith('-bom')) found.add(`${m[1]}:${m[2]}`)
  }
  return found
}

/** Multiplatform libraries are listed twice, the plain name only points at the -jvm or -android one. */
export const missingIn = (text, tree) => [...librariesIn(tree)].filter((lib) => !['', '-jvm', '-android'].some((x) => text.includes(`\n  ${lib}${x}:`)))

const download = async (path) => {
  for (const repo of REPOS) {
    const res = await fetch(repo + path)
    if (res.ok) return Buffer.from(await res.arrayBuffer())
    if (res.status !== 404) throw new Error(`${repo}${path}: ${res.status}`)
  }
  throw new Error(`${path}: in neither repository`)
}
const file = ({ group, name, version }, ext) => `${group.replaceAll('.', '/')}/${name}/${version}/${name}-${version}.${ext}`
const tag = (xml, t) => new RegExp(`<${t}>\\s*([^<]*?)\\s*</${t}>`).exec(xml)?.[1]
const numbers = (v) => v.split(/[.-]/).map((x) => parseInt(x, 10) || 0)
const newer = (a, b) => {
  const [x, y] = [numbers(a), numbers(b)]
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0)
  return false
}

/** What the generated project and both of its plugins ask for. */
function roots() {
  const capacitor = readFileSync(new URL('../node_modules/@capacitor/android/capacitor/build.gradle', import.meta.url), 'utf8')
  const ours = readFileSync(new URL('../native/lz-host/android/build.gradle', import.meta.url), 'utf8')
  const versions = Object.fromEntries([...capacitor.matchAll(/^\s*(\w+) = .*: '([\d.]+)'$/gm)].map((m) => [m[1], m[2]]))
  const list = [...`${capacitor}\n${ours}`.matchAll(/^\s*implementation ["']([^"']+)["']/gm)].map((m) => m[1].replace(/\$(\w+)/, (_, v) => versions[v]))
  // The app template adds this one (variables.gradle: coreSplashScreenVersion).
  return [...list, 'androidx.core:core-splashscreen:1.0.1']
}

async function resolve(start) {
  const libs = new Map()
  let open = start.map((c) => c.split(':'))
  while (open.length) {
    const next = []
    for (const [group, name, wanted] of open) {
      const version = wanted.replace(/[[\]]/g, '').split(',')[0]
      const key = `${group}:${name}`
      if (libs.has(key) && !newer(version, libs.get(key).version)) continue
      const pom = (await download(file({ group, name, version }, 'pom'))).toString()
      const own = pom.replace(/<dependencyManagement>[\s\S]*?<\/dependencyManagement>/, '')
      libs.set(key, { group, name, version, packaging: tag(pom, 'packaging') ?? 'jar' })
      for (const [, d] of own.matchAll(/<dependency>([\s\S]*?)<\/dependency>/g)) {
        if (!['compile', 'runtime'].includes(tag(d, 'scope') ?? 'compile') || tag(d, 'optional') === 'true') continue
        const v = tag(d, 'version')
        if (v && !v.includes('$')) next.push([tag(d, 'groupId'), tag(d, 'artifactId'), v])
      }
    }
    open = next
  }
  return [...libs.values()].sort((a, b) => `${a.group}:${a.name}`.localeCompare(`${b.group}:${b.name}`, 'en'))
}

async function generate() {
  const tmp = mkdtempSync(join(tmpdir(), 'lz-licences-'))
  const libs = await resolve(roots())
  const line = (l) => `  ${l.group}:${l.name}:${l.version}`
  const isKit = (l) => ['com.google.mlkit', 'com.google.android.gms', 'com.google.android.odml'].includes(l.group)
  const isSsh = (l) => ['com.github.mwiede', 'org.bouncycastle'].includes(l.group)
  const inside = (archive, entry) => execFileSync('unzip', ['-p', archive, entry], { maxBuffer: 1 << 26 })
  /** text → names; Google repeats the same text for dozens of components */
  const google = new Map()
  const ssh = []
  try {
    for (const l of libs) {
      if (!isSsh(l) && !(l.packaging === 'aar' && l.group.startsWith('com.google'))) continue
      const archive = join(tmp, 'a.zip')
      writeFileSync(archive, await download(file(l, l.packaging === 'aar' ? 'aar' : 'jar')))
      const entries = execFileSync('unzip', ['-Z1', archive]).toString().split('\n')
      if (isSsh(l)) {
        const texts = entries.filter((e) => /^META-INF\/LICENSE/i.test(e))
        if (!texts.length) throw new Error(`${l.name}: no licence text in the jar`)
        ssh.push(...texts.map((e) => `${l.name} – ${e.split('/').pop()}\n\n${inside(archive, e).toString().trim()}`))
      } else if (entries.includes('third_party_licenses.json')) {
        const all = inside(archive, 'third_party_licenses.txt')
        for (const [name, { start, length }] of Object.entries(JSON.parse(inside(archive, 'third_party_licenses.json')))) {
          const text = all.subarray(start, start + length).toString().trim()
          google.set(text, (google.get(text) ?? new Set()).add(name))
        }
      }
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
  const apache = (await (await fetch('https://www.apache.org/licenses/LICENSE-2.0.txt')).text()).trim()
  // The Apache licence comes in many copies that differ only in their spacing.
  const terms = /Apache License\s+Version 2\.0[\s\S]*?END OF TERMS AND CONDITIONS/g
  const plain = (s) => s.replace(/\s+/g, ' ')
  const standard = plain(apache.match(terms)[0])
  const short = (text) => text.replace(terms, (t) => (plain(t) === standard ? '[Apache License 2.0, terms as above]' : t))
  const rule = '-'.repeat(76)
  const parts = [
    `SSH connection\n${libs.filter(isSsh).map(line).join('\n')}`,
    ...ssh,
    `Apache License 2.0 (text below)\n${libs.filter((l) => !isSsh(l) && !isKit(l)).map(line).join('\n')}`,
    apache,
    `Text recognition: Google ML Kit, under the ML Kit Terms of Service\n(https://developers.google.com/ml-kit/terms) and the Android SDK License\n(https://developer.android.com/studio/terms)\n${libs.filter(isKit).map(line).join('\n')}`,
    ...[...google].map(([text, names]) => `Contained in Google's libraries: ${[...names].sort().join(', ')}\n\n${short(text)}`),
  ]
  writeFileSync(OUT, `${parts.join(`\n\n${rule}\n`)}\n`)
  console.log(`${libs.length} libraries, ${google.size} texts from Google`)
}

if (process.argv[1]?.endsWith('android-licences.mjs')) {
  const check = process.argv.indexOf('--check')
  if (check < 0) await generate()
  else {
    const tree = readFileSync(process.argv[check + 1], 'utf8')
    const missing = missingIn(readFileSync(OUT, 'utf8'), tree)
    if (!librariesIn(tree).size) throw new Error('no libraries in that file')
    if (missing.length) {
      console.error(`Not in licences/android.txt:\n  ${missing.join('\n  ')}\nRun: node scripts/android-licences.mjs`)
      process.exit(1)
    }
    console.log(`${librariesIn(tree).size} libraries, all named in licences/android.txt`)
  }
}
