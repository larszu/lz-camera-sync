/**
 * The generated phone projects are not checked in (`npx cap add …`). What the
 * camera plugin needs from them is added here, after every `cap sync`
 * (package.json: capacitor:sync:after). Running it again changes nothing.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'

const MARK = '// lz-host (scripts/cap-prepare.mjs)'

const gradle = 'android/app/build.gradle'
if (existsSync(gradle)) {
  const text = readFileSync(gradle, 'utf8')
  if (!text.includes(MARK)) {
    // jsch and bcprov both carry these OSGi files; an APK can hold only one.
    writeFileSync(gradle, `${text.trimEnd()}\n\n${MARK}\nandroid {\n    packaging {\n        resources {\n            excludes += 'META-INF/versions/*/OSGI-INF/MANIFEST.MF'\n        }\n    }\n}\n`)
    console.log(`${gradle}: packaging rule added`)
  }
}

const plist = 'ios/App/App/Info.plist'
if (existsSync(plist)) {
  const text = readFileSync(plist, 'utf8')
  // iOS closes an app that uses these without a reason to show.
  const reasons = {
    NSLocalNetworkUsageDescription: 'LZ Camera Sync connects to your cameras over Wi-Fi to back up and align their settings.',
    NSCameraUsageDescription: 'LZ Camera Sync reads the timecode off your cameras\u2019 displays.',
  }
  const missing = Object.entries(reasons).filter(([key]) => !text.includes(key))
  if (missing.length) {
    const lines = missing.map(([key, why]) => `\t<key>${key}</key>\n\t<string>${why}</string>\n`).join('')
    writeFileSync(plist, text.replace(/<\/dict>\s*<\/plist>\s*$/, () => `${lines}</dict>\n</plist>\n`))
    console.log(`${plist}: ${missing.map(([key]) => key).join(', ')} added`)
  }
}
