'use strict'
// Hands ssh.exe's password question to Fuyplex (see src/main/sessions/systemSsh.ts).
const net = require('net')
const prompt = process.argv.slice(2).join(' ')
// "none": only a notice (touch your security key); nothing to answer.
if (process.env.SSH_ASKPASS_PROMPT === 'none') process.exit(0)
const s = net.connect(process.env.FUYPLEX_ASKPASS_PIPE, () => {
  s.write(
    JSON.stringify({
      token: process.env.FUYPLEX_ASKPASS_TOKEN,
      prompt,
      confirm: process.env.SSH_ASKPASS_PROMPT === 'confirm'
    }) + '\n'
  )
})
let buf = ''
s.on('data', (d) => (buf += d))
s.on('end', () => {
  try {
    const r = JSON.parse(buf)
    if (r && r.ok === true && typeof r.value === 'string') {
      process.stdout.write(r.value + '\n')
      process.exit(0)
    }
  } catch {
    /* no answer */
  }
  process.exit(1)
})
s.on('error', () => process.exit(1))
