import net from 'node:net'

/**
 * True when a closed port on 127.0.0.1 refuses at once (Windows, Linux, macOS). WSL with
 * networkingMode=mirrored silently drops such connections instead, so tests that expect
 * "connection refused" skip there.
 */
export function loopbackRefuses(port = 1): Promise<boolean> {
  return new Promise((resolve) => {
    const s = net.connect(port, '127.0.0.1')
    const done = (v: boolean): void => {
      clearTimeout(t)
      s.destroy()
      resolve(v)
    }
    const t = setTimeout(() => done(false), 1500)
    s.on('error', (e) => done((e as NodeJS.ErrnoException).code === 'ECONNREFUSED'))
    s.on('connect', () => done(false))
  })
}
