import { describeSshError as describeConnectError } from '../../src/main/sessions/ssh'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import net from 'node:net'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { Server, utils, type Connection, type AuthContext } from 'ssh2'
import { KnownHosts, fingerprint } from '../../src/main/store/knownHosts'
import { createSshSession, type SshPrompts, type SshOptions } from '../../src/main/sessions/ssh'
import type { Session } from '../../src/main/sessions/types'

const PASSWORD = 'pa55-wörd'
const TURKISH = 'ğüşıöç İ'

interface TestServer {
  port: number
  hostPub: Buffer
  authMethods: string[]
}

let dir: string
let servers: Server[] = []
let conns: Connection[] = []
let sessions: Session[] = []
/** env requests the test servers received (KEY=value). */
let envs: string[] = []
/** Answer to the folder lookup (see shellStateCommand). */
let shellState = ''
/** The servers refuse further terminals on a connection. */
let refuseMore = false
let greeting = 'READY\r\n'

beforeEach(() => {
  shellState = 'T 10\nC /srv/app\nP 10 1 1000 bash\n'
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-ssh-'))
})

afterEach(async () => {
  for (const s of sessions) s.close()
  for (const c of conns) c.end()
  await Promise.all(servers.map((s) => new Promise<void>((r) => s.close(() => r()))))
  servers = []
  conns = []
  sessions = []
  envs = []
  refuseMore = false
  greeting = 'READY\r\n'
  fs.rmSync(dir, { recursive: true, force: true })
})

// ssh2 occasionally emits an ed25519 key its own parser rejects
// ("Malformed OpenSSH public key"); regenerate instead of flaking.
function hostKey(): { priv: string; pub: Buffer } {
  let lastErr: unknown
  for (let i = 0; i < 10; i++) {
    const k = utils.generateKeyPairSync('ed25519')
    try {
      const parsed = utils.parseKey(k.public)
      if (parsed instanceof Error) throw parsed
      return { priv: k.private, pub: parsed.getPublicSSH() }
    } catch (e) {
      lastErr = e
    }
  }
  throw lastErr
}

/** An ed25519 pair whose public half ssh2 can parse (see hostKey). */
function clientKey(opts?: Parameters<typeof utils.generateKeyPairSync>[1]): {
  private: string
  public: string
} {
  for (let i = 0; i < 10; i++) {
    const k = opts
      ? utils.generateKeyPairSync('ed25519', opts)
      : utils.generateKeyPairSync('ed25519')
    if (!(utils.parseKey(k.public) instanceof Error)) return k
  }
  throw new Error('no parseable key')
}

function startServer(
  opts: { key?: { priv: string; pub: Buffer }; clientPub?: string; kbd?: boolean } = {}
): Promise<TestServer> {
  const key = opts.key ?? hostKey()
  const authMethods: string[] = []
  const allowed = opts.clientPub ? utils.parseKey(opts.clientPub) : null
  if (allowed instanceof Error) throw allowed
  const server = new Server({ hostKeys: [key.priv] }, (conn) => {
    conns.push(conn)
    conn.on('error', () => {})
    conn.on('authentication', (ctx: AuthContext) => {
      authMethods.push(ctx.method)
      if (ctx.method === 'password' && ctx.password === PASSWORD) return ctx.accept()
      if (ctx.method === 'publickey' && allowed) {
        const ok = ctx.key.algo === allowed.type && ctx.key.data.equals(allowed.getPublicSSH())
        if (!ok) return ctx.reject()
        if (!ctx.signature) return ctx.accept()
        if (ctx.blob && allowed.verify(ctx.blob, ctx.signature, ctx.hashAlgo) === true) {
          return ctx.accept()
        }
        return ctx.reject()
      }
      if (ctx.method === 'keyboard-interactive' && opts.kbd) {
        ctx.prompt([{ prompt: 'Code: ', echo: true }], (answers) => {
          if (answers[0] === '42') ctx.accept()
          else ctx.reject()
        })
        return
      }
      ctx.reject(opts.kbd ? ['password', 'keyboard-interactive'] : ['password', 'publickey'])
    })
    conn.on('ready', () => {
      conn.on('session', (accept) => {
        const s = accept()
        s.on('pty', (acc) => acc?.())
        s.on('window-change', (acc) => acc?.())
        s.on('env', (acc, _rej, info) => {
          envs.push(`${info.key}=${info.val}`)
          acc?.()
        })
        s.on('exec', (acc, rej, info) => {
          if (refuseMore && info.command !== '/bin/sh -s') return void rej()
          const ch = acc()
          if (info.command === '/bin/sh -s') {
            // The folder lookup: answers for the terminal that sent its mark.
            let script = ''
            ch.on('data', (d: Buffer) => (script += d.toString()))
            ch.on('end', () => {
              const marked = envs.some((e) => script.includes(e.split('=')[1]))
              ch.write(marked ? shellState : '')
              ch.exit(0)
              ch.end()
            })
            return
          }
          ch.write(`EXEC ${info.command}\r\n`)
          ch.on('data', (d: Buffer) => {
            if (d.toString() !== 'bye') return void ch.write(d)
            ch.exit(0)
            ch.end()
          })
        })
        s.on('shell', (acc) => {
          const ch = acc()
          ch.write(greeting)
          ch.on('data', (d: Buffer) => {
            if (d.toString() === 'bye') {
              ch.exit(3)
              ch.end()
              return
            }
            ch.write(d)
          })
        })
      })
    })
  })
  servers.push(server)
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({ port: (server.address() as net.AddressInfo).port, hostPub: key.pub, authMethods })
    })
  })
}

function prompts(over: Partial<SshPrompts> = {}): SshPrompts & {
  verifyHostKey: ReturnType<typeof vi.fn>
  askSecret: ReturnType<typeof vi.fn>
} {
  return {
    verifyHostKey: vi.fn(over.verifyHostKey ?? (async () => true)),
    askSecret: vi.fn(over.askSecret ?? (async () => PASSWORD))
  }
}

interface Run {
  session: Session
  output: () => string
  exit: Promise<number | null>
  waitFor: (s: string) => Promise<void>
}

function run(
  port: number,
  over: Partial<SshOptions>,
  deps: {
    prompts: SshPrompts
    knownHosts?: KnownHosts
    exists?: (p: string) => boolean
    homeDir?: string
  }
): Run {
  const session = createSshSession(
    {
      host: '127.0.0.1',
      port,
      username: 'alice',
      auth: 'password',
      keyPath: null,
      secret: PASSWORD,
      cols: 80,
      rows: 24,
      ...over
    },
    {
      knownHosts: deps.knownHosts ?? new KnownHosts(path.join(dir, 'known_hosts')),
      prompts: deps.prompts,
      readFile: (p) => fs.readFileSync(p),
      exists: deps.exists ?? (() => false),
      homeDir: deps.homeDir ?? dir
    }
  )
  sessions.push(session)
  let out = ''
  const waiters: Array<() => void> = []
  session.onData((d) => {
    out += d
    for (const w of [...waiters]) w()
  })
  const exit = new Promise<number | null>((r) => session.onExit(r))
  const waitFor = (s: string): Promise<void> =>
    new Promise((resolve) => {
      const check = (): void => {
        if (out.includes(s)) {
          waiters.splice(waiters.indexOf(check), 1)
          resolve()
        }
      }
      waiters.push(check)
      check()
    })
  return { session, output: () => out, exit, waitFor }
}

test('password auth opens a shell that echoes unicode', async () => {
  const srv = await startServer()
  const p = prompts()
  const r = run(srv.port, {}, { prompts: p })
  await r.waitFor('READY')
  expect(r.output()).toContain('[fuyplex] alice@127.0.0.1:' + srv.port + ' connecting')
  r.session.write(TURKISH)
  await r.waitFor(TURKISH)
  expect(p.askSecret).not.toHaveBeenCalled()
})

test('remote shell exit reports the channel exit code once', async () => {
  const srv = await startServer()
  const r = run(srv.port, {}, { prompts: prompts() })
  const onExit = vi.fn()
  r.session.onExit(onExit)
  await r.waitFor('READY')
  r.session.write('bye')
  expect(await r.exit).toBe(3)
  r.session.close()
  r.session.write('x')
  r.session.resize(100, 30)
  expect(onExit).toHaveBeenCalledTimes(1)
})

test('wrong password ends with [fuyplex] authentication failed and null code', async () => {
  const srv = await startServer()
  const r = run(srv.port, { secret: 'nope' }, { prompts: prompts() })
  expect(await r.exit).toBeNull()
  expect(r.output()).toContain('\x1b[31m[fuyplex] authentication failed\x1b[0m')
  expect(r.output()).not.toContain('nope')
})

test('declining a new host key aborts before any auth', async () => {
  const srv = await startServer()
  const p = prompts({ verifyHostKey: async () => false })
  const r = run(srv.port, {}, { prompts: p })
  expect(await r.exit).toBeNull()
  expect(p.verifyHostKey).toHaveBeenCalledWith({
    host: '127.0.0.1',
    port: srv.port,
    fingerprint: fingerprint(srv.hostPub),
    kind: 'new',
    previous: null
  })
  expect(srv.authMethods).toEqual([])
  expect(r.output()).toContain('[fuyplex] cancelled')
  expect(fs.existsSync(path.join(dir, 'known_hosts'))).toBe(false)
})

test('accepting a new host key writes known_hosts; next connect does not prompt', async () => {
  const srv = await startServer()
  const p = prompts()
  const r = run(srv.port, {}, { prompts: p })
  await r.waitFor('READY')
  const fp = fingerprint(srv.hostPub)
  expect(fs.readFileSync(path.join(dir, 'known_hosts'), 'utf8')).toContain(
    `127.0.0.1:${srv.port} ${fp}`
  )
  const p2 = prompts()
  const r2 = run(srv.port, {}, { prompts: p2 })
  await r2.waitFor('READY')
  expect(p2.verifyHostKey).not.toHaveBeenCalled()
})

test('changed host key is refused even if the prompt says yes', async () => {
  const srv = await startServer()
  const kh = new KnownHosts(path.join(dir, 'known_hosts'))
  const old = 'SHA256:previousfingerprint'
  kh.trust('127.0.0.1', srv.port, old)
  const p = prompts({ verifyHostKey: async () => true })
  const r = run(srv.port, {}, { prompts: p, knownHosts: kh })
  expect(await r.exit).toBeNull()
  const now = fingerprint(srv.hostPub)
  expect(p.verifyHostKey).toHaveBeenCalledWith({
    host: '127.0.0.1',
    port: srv.port,
    fingerprint: now,
    kind: 'changed',
    previous: old
  })
  expect(srv.authMethods).toEqual([])
  expect(r.output()).toContain(
    `[fuyplex] HOST KEY CHANGED for 127.0.0.1:${srv.port} — connection refused (was ${old}, now ${now})`
  )
  expect(kh.get('127.0.0.1', srv.port)).toBe(old)
})

test('closed port reports connection refused quickly', async () => {
  const probe = net.createServer()
  const port = await new Promise<number>((r) =>
    probe.listen(0, '127.0.0.1', () => r((probe.address() as net.AddressInfo).port))
  )
  await new Promise<void>((r) => probe.close(() => r()))
  const r = run(port, {}, { prompts: prompts() })
  expect(await r.exit).toBeNull()
  expect(r.output()).toContain('[fuyplex] connection refused')
}, 16000)

test('askSecret returning null ends the session with [fuyplex] cancelled', async () => {
  const srv = await startServer()
  const p = prompts({ askSecret: async () => null })
  const r = run(srv.port, { secret: null }, { prompts: p })
  expect(await r.exit).toBeNull()
  expect(p.askSecret).toHaveBeenCalledWith(expect.objectContaining({ echo: false }))
  expect(r.output()).toContain('[fuyplex] cancelled')
})

test('password host without a secret asks for it', async () => {
  const srv = await startServer()
  const p = prompts()
  const r = run(srv.port, { secret: null }, { prompts: p })
  await r.waitFor('READY')
  expect(p.askSecret).toHaveBeenCalledTimes(1)
})

test('a password manager answers instead of the dialog, only when asked', async () => {
  const srv = await startServer()
  const p = prompts()
  const secretFrom = vi.fn(async () => PASSWORD)
  const r = run(srv.port, { secret: null, secretFrom }, { prompts: p })
  await r.waitFor('READY')
  expect(secretFrom).toHaveBeenCalledTimes(1)
  expect(p.askSecret).not.toHaveBeenCalled()
})

test('a password manager failure ends the login with its message', async () => {
  const srv = await startServer()
  const p = prompts()
  const secretFrom = vi.fn(async () => {
    throw new Error('KeePassXC: no entry "web".')
  })
  const r = run(srv.port, { secret: null, secretFrom }, { prompts: p })
  expect(await r.exit).toBeNull()
  expect(r.output()).toContain('password manager: KeePassXC: no entry "web".')
  expect(p.askSecret).not.toHaveBeenCalled()
})

test('a key passphrase can come from a password manager', async () => {
  const client = clientKey({ passphrase: 'kpass', cipher: 'aes256-ctr', rounds: 16 })
  const keyPath = path.join(dir, 'id_vault')
  fs.writeFileSync(keyPath, client.private)
  const srv = await startServer({ clientPub: client.public })
  const p = prompts()
  const r = run(
    srv.port,
    { auth: 'key', keyPath, secret: null, secretFrom: async () => 'kpass' },
    { prompts: p }
  )
  await r.waitFor('READY')
  expect(p.askSecret).not.toHaveBeenCalled()
})

test('key auth asks for the passphrase of an encrypted key', async () => {
  const client = clientKey({
    passphrase: 'kpass',
    cipher: 'aes256-ctr',
    rounds: 16
  })
  const keyPath = path.join(dir, 'id_test')
  fs.writeFileSync(keyPath, client.private)
  const srv = await startServer({ clientPub: client.public })
  const p = prompts({ askSecret: async () => 'kpass' })
  const r = run(srv.port, { auth: 'key', keyPath, secret: null }, { prompts: p })
  await r.waitFor('READY')
  expect(p.askSecret).toHaveBeenCalledTimes(1)
  expect(srv.authMethods).toContain('publickey')
})

test('unreadable key file reports cannot read key file', async () => {
  const srv = await startServer()
  const r = run(
    srv.port,
    { auth: 'key', keyPath: path.join(dir, 'missing'), secret: null },
    { prompts: prompts() }
  )
  expect(await r.exit).toBeNull()
  expect(r.output()).toContain('[fuyplex] cannot read key file')
})

test('keyboard-interactive answers prompts via askSecret', async () => {
  const srv = await startServer({ kbd: true })
  const p = prompts({ askSecret: async () => '42' })
  const r = run(srv.port, { auth: 'interactive', secret: null }, { prompts: p })
  await r.waitFor('READY')
  expect(p.askSecret).toHaveBeenCalledWith(
    expect.objectContaining({ prompt: 'Code: ', echo: true })
  )
})

test('quick connect falls back to password when no agent or keys exist', async () => {
  const srv = await startServer()
  const exists = vi.fn(() => false)
  const p = prompts()
  const r = run(
    srv.port,
    { auth: 'auto', secret: null },
    { prompts: p, exists, homeDir: path.join(dir, 'home') }
  )
  await r.waitFor('READY')
  expect(exists).toHaveBeenCalledWith('\\\\.\\pipe\\openssh-ssh-agent')
  expect(exists).toHaveBeenCalledWith(path.join(dir, 'home', '.ssh', 'id_ed25519'))
  expect(exists).toHaveBeenCalledWith(path.join(dir, 'home', '.ssh', 'id_rsa'))
  expect(p.askSecret).toHaveBeenCalledTimes(1)
  expect(srv.authMethods).toContain('password')
})

test('quick connect uses ~/.ssh/id_ed25519 when present', async () => {
  const client = clientKey()
  const home = path.join(dir, 'home')
  fs.mkdirSync(path.join(home, '.ssh'), { recursive: true })
  const keyPath = path.join(home, '.ssh', 'id_ed25519')
  fs.writeFileSync(keyPath, client.private)
  const srv = await startServer({ clientPub: client.public })
  const p = prompts()
  const r = run(
    srv.port,
    { auth: 'auto', secret: null },
    { prompts: p, exists: (f) => f === keyPath, homeDir: home }
  )
  await r.waitFor('READY')
  expect(p.askSecret).not.toHaveBeenCalled()
})

test('quick connect skips an encrypted key when the passphrase is cancelled', async () => {
  const client = clientKey({
    passphrase: 'kpass',
    cipher: 'aes256-ctr',
    rounds: 16
  })
  const home = path.join(dir, 'home')
  fs.mkdirSync(path.join(home, '.ssh'), { recursive: true })
  const keyPath = path.join(home, '.ssh', 'id_ed25519')
  fs.writeFileSync(keyPath, client.private)
  const srv = await startServer({ clientPub: client.public })
  const answers = [null, PASSWORD]
  const p = prompts({ askSecret: async () => answers.shift() ?? null })
  const r = run(
    srv.port,
    { auth: 'auto', secret: null },
    { prompts: p, exists: (f) => f === keyPath, homeDir: home }
  )
  await r.waitFor('READY')
  expect(p.askSecret).toHaveBeenCalledTimes(2)
  expect(srv.authMethods).not.toContain('publickey')
  expect(srv.authMethods).toContain('password')
})

test('session ending while the new-key prompt is open cancels it and never trusts the key', async () => {
  const srv = await startServer()
  let release: (ok: boolean) => void = () => {}
  const req = Object.assign(
    new Promise<boolean>((r) => {
      release = r
    }),
    { requestId: 'req-1' }
  )
  const cancel = vi.fn()
  const p = { ...prompts({ verifyHostKey: () => req }), cancel }
  const r = run(srv.port, {}, { prompts: p })
  await vi.waitFor(() => expect(p.verifyHostKey).toHaveBeenCalled())
  r.session.close()
  expect(cancel).toHaveBeenCalledWith('req-1')
  release(true)
  await new Promise((res) => setTimeout(res, 100))
  expect(fs.existsSync(path.join(dir, 'known_hosts'))).toBe(false)
  expect(srv.authMethods).toEqual([])
})

test('a split opens its shell in the given folder and the folder can be looked up', async () => {
  const srv = await startServer()
  const r = run(srv.port, { startIn: '/var/log' }, { prompts: prompts() })
  await r.waitFor("sh '/var/log'")
  expect(envs.some((e) => e.startsWith('LC_FUYPLEX_TERM='))).toBe(true)
  expect(await r.session.cwd!()).toBe('/srv/app')
})

test('an unsafe start folder falls back to a plain shell', async () => {
  const srv = await startServer()
  const r = run(srv.port, { startIn: "/tmp/it's" }, { prompts: prompts() })
  await r.waitFor('READY')
  expect(r.output()).not.toContain('EXEC')
})

test('remote folder helpers accept only plain absolute paths', async () => {
  const { isRemoteDir, startInCommand } = await import('../../src/main/sessions/ssh')
  expect(isRemoteDir('/var/log')).toBe(true)
  expect(isRemoteDir('/home/me/My Docs')).toBe(true)
  for (const bad of ['var/log', "/a'b", '/a\\b', '/a\nb', '', 5])
    expect(isRemoteDir(bad)).toBe(false)
  expect(startInCommand('/srv')).toBe("cd '/srv' 2>/dev/null; exec $SHELL -l")
})

test('security check: probes auth methods with "none", then reports algorithms and login tips', async () => {
  const srv = await startServer()
  const r = run(srv.port, { audit: true, username: 'root' }, { prompts: prompts() })
  await r.waitFor('READY')
  expect(srv.authMethods).toEqual(['none', 'password'])
  const out = r.output()
  expect(out).toMatch(/SSH security: (strong|dated|weak)/)
  expect(out).toContain('Key exchange')
  expect(out).toContain('Terrapin')
  expect(out).not.toContain('No strict-kex')
  expect(out).toContain('Server still offers')
  expect(out).toContain('PermitRootLogin no')
  expect(out).toContain('PasswordAuthentication no')
  expect(out.indexOf('SSH security')).toBeLessThan(out.indexOf('READY'))
})

test('without the security check no "none" probe is sent', async () => {
  const srv = await startServer()
  const r = run(srv.port, {}, { prompts: prompts() })
  await r.waitFor('READY')
  expect(srv.authMethods).toEqual(['password'])
  expect(r.output()).not.toContain('SSH security')
})

test('security check without tips: report only', async () => {
  const srv = await startServer()
  const r = run(
    srv.port,
    { audit: true, auditTips: false, username: 'root' },
    { prompts: prompts() }
  )
  await r.waitFor('READY')
  expect(r.output()).toContain('SSH security')
  expect(r.output()).not.toContain('Hardening tips')
})

test('a connection this PC blocks points at the VPN or firewall, not the server', () => {
  const e = Object.assign(new Error('connect EACCES 192.168.127.140:22'), { code: 'EACCES' })
  expect(describeConnectError(e)).toMatch(/this PC blocks .*VPN or firewall.*Local network sharing/)
})

/** Follows a session made by `split` the way run() follows the first one. */
function follow(session: Session): { output: () => string; exit: Promise<number | null> } {
  let out = ''
  session.onData((d) => (out += d))
  const exit = new Promise<number | null>((r) => session.onExit(r))
  return { output: () => out, exit }
}

test('a split shares the connection, opens in the same folder, and outlives the first pane', async () => {
  const srv = await startServer()
  const p = prompts()
  const r = run(srv.port, {}, { prompts: p })
  expect(r.session.split!({ cols: 80, rows: 24 })).toBeNull() // still logging in
  await r.waitFor('READY')
  const beside = r.session.split!({ cols: 40, rows: 24 })!
  const b = follow(beside)
  await vi.waitFor(() => expect(b.output()).toContain("sh '/srv/app'"))
  expect(b.output()).not.toMatch(/su -|sudo/)
  expect(conns).toHaveLength(1)
  expect(p.askSecret).not.toHaveBeenCalled()
  r.session.write('bye')
  expect(await r.exit).toBe(3)
  beside.write('still here')
  await vi.waitFor(() => expect(b.output()).toContain('still here'))
  beside.write('bye')
  expect(await b.exit).toBe(0)
})

test('a split of a root shell becomes root the same way and goes to its folder', async () => {
  shellState = 'T 10\nC /home/alice\nP 10 1 1000 bash\nP 11 10 0 su\nP 12 11 0 bash\n'
  const srv = await startServer()
  const asked: string[] = []
  const r = run(
    srv.port,
    {
      rootSecret: async (how) => {
        asked.push(how)
        return 'r00t'
      }
    },
    { prompts: prompts() }
  )
  await r.waitFor('READY')
  const beside = r.session.split!({ cols: 80, rows: 24 })!
  const b = follow(beside)
  await vi.waitFor(() => expect(b.output()).toContain('su -'))
  // The test server echoes: this stands for the question of su, then root's prompt.
  beside.write('\x1b[0mPassword: ')
  await vi.waitFor(() => expect(b.output()).toContain('r00t'), 3000)
  beside.write('\x1b[0mroot@srv:~# ')
  await vi.waitFor(() => expect(b.output()).toContain('cd -P /proc/12/cwd && clear'), 3000)
  expect(asked).toEqual(['su'])
  expect(conns).toHaveLength(1)
})

test('a server that refuses a second terminal gives the split a connection of its own', async () => {
  const srv = await startServer()
  const r = run(srv.port, {}, { prompts: prompts() })
  await r.waitFor('READY')
  refuseMore = true
  const b = follow(r.session.split!({ cols: 80, rows: 24 })!)
  await vi.waitFor(() => expect(conns).toHaveLength(2))
  void b
})

test('a split on a server without /proc or sh asks for a plain shell', async () => {
  shellState = ''
  const srv = await startServer()
  const r = run(srv.port, {}, { prompts: prompts() })
  await r.waitFor('READY')
  const b = follow(r.session.split!({ cols: 80, rows: 24 })!)
  await vi.waitFor(() => expect(b.output()).toContain('READY'), 3000)
  expect(b.output()).not.toContain('EXEC')
  expect(conns).toHaveLength(1)
})

test('a clean login shows only the prompt; the welcome text goes to the log', async () => {
  greeting = 'Welcome to srv\r\n\x1b[?2004halice@srv:~$ '
  const srv = await startServer()
  const r = run(srv.port, { clean: 'clear', audit: true }, { prompts: prompts() })
  let hidden = ''
  r.session.onHidden!((d) => (hidden += d))
  r.session.write('uptime')
  await r.waitFor('alice@srv:~$ uptime')
  expect(r.output()).toContain('\x1b[H\x1b[2J\x1b[3J')
  expect(r.output()).not.toMatch(/Welcome|Hardening tips|SSH security/)
  expect(hidden).toContain('Welcome to srv')
})

test('what is typed before the terminal is there is sent, not lost', async () => {
  const srv = await startServer()
  const r = run(srv.port, {}, { prompts: prompts() })
  r.session.write('uptime')
  r.session.write(' -p')
  await r.waitFor('READY')
  await r.waitFor('uptime -p')
})

test('a command that waits is never the answer to a question of the login', async () => {
  greeting = 'Accept the terms? [y/N] '
  const srv = await startServer()
  const r = run(srv.port, { clean: 'clear' }, { prompts: prompts() })
  r.session.write('uptime\r')
  await r.waitFor('[y/N] ')
  await new Promise((done) => setTimeout(done, 200))
  expect(r.output()).not.toContain('uptime')
  // The user answers; the command follows at the prompt.
  r.session.write('y\r\nalice@srv:~$ ')
  await r.waitFor('alice@srv:~$ uptime')
})

test('Ctrl+C reaches a login that hangs and drops the command that waits', async () => {
  greeting = 'Loading profile\r\n'
  const srv = await startServer()
  const r = run(srv.port, { clean: 'clear' }, { prompts: prompts() })
  r.session.write('uptime\r')
  await vi.waitFor(() => expect(envs.length).toBeGreaterThan(0))
  await new Promise((done) => setTimeout(done, 150))
  r.session.write('\x03')
  await r.waitFor('Loading profile\r\n\x03')
  r.session.write('\r\nalice@srv:~$ ')
  await new Promise((done) => setTimeout(done, 200))
  expect(r.output()).not.toContain('uptime')
})

test('the refused split leaves no connection behind when the first pane is closed', async () => {
  const srv = await startServer()
  const r = run(srv.port, {}, { prompts: prompts() })
  await r.waitFor('READY')
  let ended = false
  conns[0].on('close', () => (ended = true))
  refuseMore = true
  const b = follow(r.session.split!({ cols: 80, rows: 24 })!)
  r.session.close()
  await vi.waitFor(() => expect(conns).toHaveLength(2), 3000)
  await vi.waitFor(() => expect(ended).toBe(true), 3000)
  void b
})
