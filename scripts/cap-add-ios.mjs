/**
 * `npx cap add ios` with Swift packages. Capacitor 7's own command insists on
 * CocoaPods even with `--packagemanager SPM`; this does its remaining two
 * steps: unpack the template, set the app's name and id. `npx cap sync ios`
 * does the rest.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'

if (existsSync('ios')) throw new Error('ios/ is already there')
const { app } = JSON.parse(execFileSync(process.execPath, ['node_modules/@capacitor/cli/bin/capacitor', 'config', '--json'], { encoding: 'utf8' }))
mkdirSync('ios')
execFileSync('tar', ['-xzf', 'node_modules/@capacitor/cli/assets/ios-spm-template.tar.gz', '-C', 'ios'])

function edit(file, pattern, text) {
  const before = readFileSync(file, 'utf8')
  const after = before.replace(pattern, () => text)
  if (after === before) throw new Error(`${file}: template changed`)
  writeFileSync(file, after)
}
edit('ios/App/App.xcodeproj/project.pbxproj', /PRODUCT_BUNDLE_IDENTIFIER = [^;]+/g, `PRODUCT_BUNDLE_IDENTIFIER = ${app.appId}`)
edit('ios/App/App/Info.plist', /(?<=<key>CFBundleDisplayName<\/key>\s*<string>)[^<]*/, app.appName)
console.log(`ios/ added: ${app.appName}, ${app.appId}`)
