// ssh2 drops the connection ("Bad packet length") on any packet above 35000 bytes.
// OpenSSH servers send larger ones: text pasted at a prompt that does not echo is
// answered with an "ignore" packet of the same size. This raises the limit to the one
// OpenSSH itself uses. Run by `npm install` (postinstall); tests/unit/sshPackets.test.ts
// fails if it did not.
const fs = require('node:fs')
const path = require('node:path')

const OLD = 'const MAX_PACKET_SIZE = 35000;'
const NEW = 'const MAX_PACKET_SIZE = 256 * 1024;'

/** Raises the limit in ssh2's crypto.js; false if it was already raised. */
function raisePacketLimit(file) {
  const text = fs.readFileSync(file, 'utf8')
  if (text.includes(NEW)) return false
  if (!text.includes(OLD)) throw new Error(`ssh2 packet limit not found in ${file}`)
  fs.writeFileSync(file, text.replace(OLD, NEW))
  return true
}

module.exports = { raisePacketLimit }

if (require.main === module) {
  const file = path.join(__dirname, '..', 'node_modules', 'ssh2', 'lib', 'protocol', 'crypto.js')
  if (raisePacketLimit(file)) console.log('ssh2 packet limit raised to 256 KB')
}
