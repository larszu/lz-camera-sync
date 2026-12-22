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
