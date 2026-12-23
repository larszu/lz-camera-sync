'use strict'
const { utils } = require('ssh2')

/**
 * A fresh ed25519 host key for tests and the simulator. ssh2 1.17 cuts leading zero bytes off the public key,
 * so about 1 in 256 keys comes out one byte short and cannot be read back; such a key is drawn again.
 */
function ed25519HostKey(generate = () => utils.generateKeyPairSync('ed25519')) {
  for (let i = 0; i < 20; i++) {
    const key = generate()
    if (!(utils.parseKey(key.private) instanceof Error) && !(utils.parseKey(key.public) instanceof Error)) return key
  }
  throw new Error('ssh2 returned no readable ed25519 key in 20 attempts')
}

module.exports = { ed25519HostKey }
