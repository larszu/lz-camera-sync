import assert from 'node:assert'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import ssh2 from 'ssh2'
const { ed25519HostKey } = createRequire(import.meta.url)('./host-key.cjs')

const good = ed25519HostKey()
/** The key ssh2 writes when the public key starts with a zero byte: one byte short. */
const short = () => {
  const blob = Buffer.from(good.public.split(' ')[1], 'base64')
  const cut = Buffer.concat([blob.subarray(0, 15), Buffer.from([0, 0, 0, 31]), blob.subarray(20)])
  return { private: good.private, public: `ssh-ed25519 ${cut.toString('base64')}` }
}

test('a key that ssh2 cut short is drawn again', () => {
  assert.ok(ssh2.utils.parseKey(short().public) instanceof Error)
  const keys = [short(), short(), good]
  assert.strictEqual(ed25519HostKey(() => keys.shift()), good)
})

test('only unreadable keys end in an error instead of a loop', () => {
  assert.throws(() => ed25519HostKey(short), /no readable ed25519 key/)
})
