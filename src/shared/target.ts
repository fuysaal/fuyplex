export interface Target {
  username: string
  host: string
  port: number
}

function parsePort(s: string): number | null {
  if (!/^\d+$/.test(s)) return null
  const n = Number(s)
  return n >= 1 && n <= 65535 ? n : null
}

export function parseTarget(input: string, defaultUser: string): Target | null {
  const s = input.trim()
  if (!s) return null
  const at = s.lastIndexOf('@')
  const userPart = at >= 0 ? s.slice(0, at) : ''
  const rest = at >= 0 ? s.slice(at + 1) : s
  if (at >= 0 && userPart === '') return null
  const username = at >= 0 ? userPart : defaultUser
  if (/\s/.test(username)) return null

  let host: string
  let port = 22
  if (rest.startsWith('[')) {
    const close = rest.indexOf(']')
    if (close < 0) return null
    host = rest.slice(1, close)
    const tail = rest.slice(close + 1)
    if (tail !== '') {
      if (!tail.startsWith(':')) return null
      const p = parsePort(tail.slice(1))
      if (p === null) return null
      port = p
    }
  } else {
    const colons = rest.split(':').length - 1
    if (colons === 1) {
      const i = rest.indexOf(':')
      host = rest.slice(0, i)
      const p = parsePort(rest.slice(i + 1))
      if (p === null) return null
      port = p
    } else {
      host = rest
    }
  }
  if (!host || /[\s/@]/.test(host)) return null
  return { username, host, port }
}
