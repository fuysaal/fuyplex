'use strict'
// ssh.exe's ProxyCommand for SOCKS5 and HTTP proxies (see src/main/sessions/systemSsh.ts).
const net = require('net')
const [type, proxyHost, proxyPort, host, port] = process.argv.slice(2)
const fail = (m) => {
  process.stderr.write('Fuyplex proxy: ' + m + '\n')
  process.exit(1)
}
const s = net.connect(Number(proxyPort), proxyHost)
s.setTimeout(20000, () => fail('the proxy did not answer'))
s.on('error', (e) =>
  fail('cannot reach the proxy ' + proxyHost + ':' + proxyPort + ' (' + e.code + ')')
)
let buf = Buffer.alloc(0)
let stage = 0
const target = host.includes(':') ? '[' + host + ']:' + port : host + ':' + port
const ready = (rest) => {
  s.removeListener('data', onData)
  s.setTimeout(0)
  if (rest.length) process.stdout.write(rest)
  process.stdin.pipe(s)
  s.pipe(process.stdout)
  s.on('end', () => process.exit(0))
  s.on('close', () => process.exit(0))
  process.stdin.on('end', () => s.end())
}
const onData = (d) => {
  buf = Buffer.concat([buf, d])
  if (type === 'http') {
    const i = buf.indexOf('\r\n\r\n')
    if (i < 0) return
    const m = /^HTTP\/1\.[01] (\d{3})/.exec(buf.subarray(0, i).toString('latin1'))
    if (!m || m[1] !== '200')
      fail(
        m && m[1] === '407'
          ? 'the HTTP proxy wants a login'
          : 'the HTTP proxy answered ' + (m ? m[1] : 'something unexpected')
      )
    return ready(buf.subarray(i + 4))
  }
  if (stage === 0) {
    if (buf.length < 2) return
    if (buf[0] !== 5 || buf[1] !== 0) fail('the SOCKS proxy wants a login')
    buf = buf.subarray(2)
    stage = 1
    const name = Buffer.from(host, 'utf8')
    s.write(
      Buffer.concat([
        Buffer.from([5, 1, 0, 3, name.length]),
        name,
        Buffer.from([Number(port) >> 8, Number(port) & 255])
      ])
    )
  }
  if (buf.length < 5) return
  const len = buf[3] === 1 ? 4 : buf[3] === 4 ? 16 : buf[3] === 3 ? 1 + buf[4] : -1
  if (len < 0) fail('the SOCKS proxy sent something unexpected')
  if (buf.length < 4 + len + 2) return
  if (buf[1] !== 0) fail('the SOCKS proxy refused (code ' + buf[1] + ')')
  ready(buf.subarray(4 + len + 2))
}
s.on('data', onData)
s.on('connect', () => {
  if (type === 'http')
    s.write(
      'CONNECT ' + target + ' HTTP/1.1\r\nHost: ' + target + '\r\nUser-Agent: Fuyplex\r\n\r\n'
    )
  else s.write(Buffer.from([5, 1, 0]))
})
