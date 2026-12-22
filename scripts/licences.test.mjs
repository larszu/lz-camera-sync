import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { licences, licenceText, packageOf, shippedPackages } from './licences.mjs'
import { librariesIn, missingIn } from './android-licences.mjs'

const file = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

test('the build writes the licence texts of every shipped package', () => {
  let out
  const bundled = new URL('../node_modules/@capacitor/core/dist/index.js', import.meta.url).pathname
  licences().generateBundle.call({ getModuleIds: () => [bundled], emitFile: (f) => { out = f } })
  assert.equal(out.fileName, 'licences.txt')
  for (const part of ['SIL OPEN FONT LICENSE', 'Copyright (c) Meta Platforms', '\n@capacitor/core ', '\nssh2 ', 'JCraft', 'Legion of the Bouncy Castle']) assert.ok(out.source.includes(part), part)
  // `usb` carries libusb, which is LGPL.
  if ([...shippedPackages()].some((d) => /[\\/]usb$/.test(d))) assert.match(out.source, /GNU LESSER GENERAL PUBLIC LICENSE/)
  assert.match(file('vite.config.ts'), /licences\(\)/)
})

test('a package without a text stops the build', () => {
  assert.throws(() => licenceText(new URL('../native/lz-host', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), /no licence text/)
})

test('finds the package of a bundled module', () => {
  assert.equal(packageOf('/x/node_modules/react/index.js'), '/x/node_modules/react')
  assert.equal(packageOf('/x/node_modules/a/node_modules/@b/c/d/e.css?v=1'), '/x/node_modules/a/node_modules/@b/c')
  assert.equal(packageOf('/x/src/main.tsx'), undefined)
})

test('licences/android.txt names the libraries of our plugin in the version it uses', () => {
  const uses = [...file('native/lz-host/android/build.gradle').matchAll(/^\s*implementation '([^']+)'/gm)].map((m) => m[1])
  assert.ok(uses.length > 2)
  for (const lib of uses) assert.ok(file('licences/android.txt').includes(`\n  ${lib}\n`), lib)
})

test('a library without a text in the Gradle tree is noticed', () => {
  const tree = ['+--- project :lz-host', '|    +--- com.github.mwiede:jsch:2.28.9', '|    +--- org.example:new-thing:1.0', '|    |    \\--- androidx.core:core:1.2.0 -> 1.15.0 (*)', '\\--- org.jetbrains.kotlin:kotlin-bom:1.9.25'].join('\n')
  assert.deepEqual([...librariesIn(tree)], ['com.github.mwiede:jsch', 'org.example:new-thing', 'androidx.core:core'])
  assert.deepEqual(missingIn(file('licences/android.txt'), tree), ['org.example:new-thing'])
})
