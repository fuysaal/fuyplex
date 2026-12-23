import { describe, it, test, expect, beforeAll, afterAll, vi } from 'vitest'
import { systemSshArgs, type SystemSshTarget } from '../../src/main/sessions/systemSsh'

const base: SystemSshTarget = {
  host: 'db.corp',
  port: 2222,
  username: 'ops',
  auth: 'agent',
  keyPath: null
}

describe('Windows OpenSSH arguments', () => {
  it('a terminal: port, user, keepalive, a tty and the host last', () => {
    const a = systemSshArgs(base, 'terminal')
    expect(a).toEqual(expect.arrayContaining(['-p', '2222', '-l', 'ops', '-t', '-a']))
    expect(a).toContain('ServerAliveInterval=30')
    expect(a[a.length - 1]).toBe('db.corp')
    // The agent is never forwarded unless the host asks for it.
    expect(a).not.toContain('-A')
  })

  it('a key file is offered with its certificate (ssh finds <key>-cert.pub itself)', () => {
    const a = systemSshArgs(
      { ...base, auth: 'key', keyPath: 'C:\\Users\\a\\.ssh\\id_ed25519_sk' },
      'terminal'
    )
    const i = a.indexOf('-i')
    expect(a[i + 1]).toBe('C:\\Users\\a\\.ssh\\id_ed25519_sk')
  })

  it('password login is preferred for a password host', () => {
    const a = systemSshArgs({ ...base, auth: 'password' }, 'terminal')
    expect(a).toContain('PreferredAuthentications=keyboard-interactive,password')
  })

  it('Kerberos: GSSAPI first, the ticket kept on this PC, in terminals and SFTP', () => {
    for (const mode of ['terminal', 'sftp'] as const) {
      const a = systemSshArgs({ ...base, auth: 'kerberos' }, mode)
      expect(a).toContain('GSSAPIAuthentication=yes')
      expect(a).toContain('GSSAPIDelegateCredentials=no')
      expect(a).toContain('PreferredAuthentications=gssapi-with-mic,keyboard-interactive,password')
    }
  })

  it('tunnels, X11, agent forwarding and a start folder in a terminal', () => {
    const a = systemSshArgs(
      {
        ...base,
        agentForward: true,
        x11: true,
        forwards: [
          { type: 'L', bindPort: 8080, host: 'web', port: 80 },
          { type: 'R', bindPort: 9000, host: 'localhost', port: 3000 },
          { type: 'D', bindPort: 1080, host: '', port: 0 }
        ]
      },
      'terminal',
      '/srv/app'
    )
    expect(a).toEqual(
      expect.arrayContaining([
        '-A',
        '-X',
        '-L',
        '127.0.0.1:8080:web:80',
        '-R',
        '9000:localhost:3000',
        '-D',
        '127.0.0.1:1080'
      ])
    )
    expect(a[a.length - 2]).toBe('db.corp')
    expect(a[a.length - 1]).toBe("cd '/srv/app' 2>/dev/null; exec $SHELL -l")
  })

  it('SFTP: the subsystem only, no tty, no tunnels and no agent', () => {
    const a = systemSshArgs(
      {
        ...base,
        agentForward: true,
        x11: true,
        forwards: [{ type: 'D', bindPort: 1, host: '', port: 0 }]
      },
      'sftp'
    )
    expect(a.slice(-3)).toEqual(['-s', 'db.corp', 'sftp'])
    expect(a).not.toContain('-t')
    expect(a).not.toContain('-A')
    expect(a).not.toContain('-X')
    expect(a).not.toContain('-D')
  })

  it('jump hosts become one -J list, closest first', () => {
    const a = systemSshArgs(
      {
        ...base,
        jump: {
          host: 'bastion2',
          port: 22,
          username: 'j2',
          auth: 'agent',
          keyPath: null,
          jump: { host: 'bastion1', port: 2200, username: 'j1', auth: 'agent', keyPath: null }
        }
      },
      'terminal'
    )
    const j = a.indexOf('-J')
    expect(a[j + 1]).toBe('j1@bastion1:2200,j2@bastion2:22')
  })

  it('a proxy command is passed on; SOCKS and HTTP go through the helper, never directly', () => {
    expect(
      systemSshArgs(
        { ...base, proxy: { type: 'command', command: 'nc -X 5 -x px:1080 %h %p' } },
        'terminal'
      )
    ).toContain('ProxyCommand=nc -X 5 -x px:1080 %h %p')
    expect(() =>
      systemSshArgs({ ...base, proxy: { type: 'socks5', host: 'px', port: 1080 } }, 'terminal')
    ).toThrow('PROXY_UNSUPPORTED')
    const helper = { node: 'C:\\Fuyplex\\Fuyplex.exe', script: 'C:\\p\\proxy.js' }
    expect(
      systemSshArgs(
        { ...base, proxy: { type: 'http', host: 'px.corp', port: 3128 } },
        'sftp',
        undefined,
        helper
      )
    ).toContain('ProxyCommand="C:\\Fuyplex\\Fuyplex.exe" "C:\\p\\proxy.js" http px.corp 3128 %h %p')
    // A proxy with jump hosts would be dropped by ssh -J: refused instead.
    expect(() =>
      systemSshArgs(
        {
          ...base,
          proxy: { type: 'socks5', host: 'px', port: 1080 },
          jump: { ...base, host: 'bastion', port: 22 }
        },
        'terminal',
        undefined,
        helper
      )
    ).toThrow('PROXY_WITH_JUMP')
    expect(() =>
      systemSshArgs(
        { ...base, proxy: { type: 'socks5', host: '-oX', port: 1080 } },
        'terminal',
        undefined,
        helper
      )
    ).toThrow('INVALID_ARGS')
  })

  it('refuses names ssh would read as options', () => {
    expect(() => systemSshArgs({ ...base, host: '-oProxyCommand=calc' }, 'terminal')).toThrow(
      'INVALID_ARGS'
    )
    expect(() => systemSshArgs({ ...base, username: '-x' }, 'terminal')).toThrow('INVALID_ARGS')
    expect(() =>
      systemSshArgs(
        { ...base, jump: { host: 'a,b', port: 22, username: 'u', auth: 'agent', keyPath: null } },
        'terminal'
      )
    ).toThrow('INVALID_ARGS')
  })
})

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Server } from 'ssh2'
import { ed25519Pair } from '../helpers/ed25519'
import { startSftpServer, type SftpTestServer } from '../helpers/sftpServer'
import {
  ASKPASS_ARGS,
  proxyWithoutAskpass,
  withoutProxyAskpass,
  AskpassServer,
  askpassVia,
  classifyAskpass,
  findSshExe,
  keygenFor,
  knownHostsLine,
  openSystemSftp,
  probeHostKey,
  trustForOpenSsh,
  proxyHelper,
  PROXY_HELPER_ENV
} from '../../src/main/sessions/systemSsh'
import { openProxy } from '../../src/main/sessions/proxy'
import net from 'node:net'

/** SOCKS5 and HTTP CONNECT proxies that send every name to 127.0.0.1 and note it. */
function testProxies(seen: string[]): { socks: net.Server; http: net.Server } {
  const quiet = (s: net.Socket): net.Socket => s.on('error', () => {})
  const socks = net.createServer((c) => {
    quiet(c).once('data', () => {
      c.write(Buffer.from([5, 0]))
      c.once('data', (req) => {
        const len = req[4]
        const host = req.subarray(5, 5 + len).toString()
        const port = req.readUInt16BE(5 + len)
        seen.push(`socks ${host}:${port}`)
        const up = quiet(
          net.connect(port, '127.0.0.1', () => {
            c.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]))
            c.pipe(up).pipe(c)
          })
        )
      })
    })
  })
  const http = net.createServer((c) => {
    quiet(c)
    let head = ''
    const onData = (d: Buffer): void => {
      head += d.toString('latin1')
      const i = head.indexOf('\r\n\r\n')
      if (i < 0) return
      c.removeListener('data', onData)
      const m = /^CONNECT (\S+):(\d+) /.exec(head)!
      seen.push(`http ${m[1]}:${m[2]}`)
      const up = quiet(
        net.connect(Number(m[2]), '127.0.0.1', () => {
          c.write('HTTP/1.1 200 Connection established\r\n\r\n')
          c.pipe(up).pipe(c)
        })
      )
    }
    c.on('data', onData)
  })
  return { socks, http }
}
const listenOn = (s: net.Server): Promise<number> =>
  new Promise((r) => s.listen(0, '127.0.0.1', () => r((s.address() as net.AddressInfo).port)))

describe('askpass questions', () => {
  it('answers secrets and refuses host-key and yes/no questions (they may arrive cut)', () => {
    expect(
      classifyAskpass({
        prompt: "The authenticity of host '[127.0.0.1]:2222' can't be established.",
        confirm: false
      })
    ).toEqual({ kind: 'refuse' })
    expect(
      classifyAskpass({ prompt: "Please type 'yes', 'no' or the fingerprint: ", confirm: false })
    ).toEqual({ kind: 'refuse' })
    expect(classifyAskpass({ prompt: "ops@db's password: ", confirm: false })).toEqual({
      kind: 'secret',
      echo: false
    })
    expect(classifyAskpass({ prompt: 'Enter PIN for ED25519-SK key: ', confirm: false })).toEqual({
      kind: 'secret',
      echo: false
    })
    expect(classifyAskpass({ prompt: 'Allow use of key?', confirm: true })).toEqual({
      kind: 'refuse'
    })
  })
})

const ssh = process.platform === 'win32' ? findSshExe() : null

describe.runIf(ssh !== null)('SFTP through Windows OpenSSH (real ssh.exe)', () => {
  let server: SftpTestServer
  let root: string
  let askpass: AskpassServer
  let helpers: string
  beforeAll(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-syssh-'))
    fs.mkdirSync(path.join(root, 'home'), { recursive: true })
    fs.writeFileSync(path.join(root, 'home', 'hello.txt'), 'hi from the server')
    server = await startSftpServer({
      root,
      user: 'tester',
      password: 'pw-123',
      hostKey: ed25519Pair().private
    })
    // The shipped helpers, in a folder like C:\\Program Files or a user name with ş.
    helpers = path.join(root, 'Prögram Files ş', 'helpers')
    fs.cpSync('resources/helpers', helpers, { recursive: true })
    askpass = new AskpassServer(helpers)
  })
  afterAll(async () => {
    askpass.close()
    await server.close()
    fs.rmSync(root, { recursive: true, force: true })
  })

  it('checks the key first, logs in through the password dialog and lists files; a wrong password fails plainly', async () => {
    // Never the user's own known_hosts or config.
    const known = path.join(root, 'known_hosts')
    const isolate = ['-F', 'NUL', '-o', `UserKnownHostsFile=${known}`]
    const target = {
      host: '127.0.0.1',
      port: server.port,
      username: 'tester',
      auth: 'password' as const,
      keyPath: null
    }
    const asked: string[] = []
    const open = async (password: string): Promise<import('ssh2').SFTPWrapper> => {
      await trustForOpenSsh(target, {
        keygen: keygenFor(ssh!),
        file: known,
        probe: probeHostKey,
        decide: async (key) => {
          asked.push('hostKey ' + key.length)
          return true
        }
      })
      const reg = askpass.register(
        askpassVia(target, {
          secret: async (p) => {
            asked.push('secret ' + p.prompt)
            return password
          }
        })
      )
      return openSystemSftp(
        ssh!,
        [...isolate, ...systemSshArgs(target, 'sftp')],
        reg.env,
        reg.release,
        undefined,
        undefined,
        reg.cwd
      )
    }

    const sftp = await open('pw-123')
    expect(asked.filter((a) => a.startsWith('hostKey'))).toHaveLength(1)
    expect(fs.readFileSync(known, 'utf8')).toMatch(/^\[127\.0\.0\.1\]:\d+ ssh-ed25519 /)
    expect(asked.some((a) => /password/i.test(a))).toBe(true)
    const list = await new Promise<string[]>((resolve, reject) =>
      sftp.readdir('/home', (err, l) => (err ? reject(err) : resolve(l.map((e) => e.filename))))
    )
    expect(list).toContain('hello.txt')
    const closed = new Promise<void>((r) => sftp.once('close', () => r()))
    sftp.end()
    await closed

    // Known now: no second key question. A wrong password ends with ssh's own reason.
    await expect(open('wrong')).rejects.toThrow(/Permission denied|Too many|password/i)
    expect(asked.filter((a) => a.startsWith('hostKey'))).toHaveLength(1)
  }, 60000)

  it('cancelling the password stops ssh.exe instead of leaving it waiting', async () => {
    const known = path.join(root, 'known_hosts')
    const target = {
      host: '127.0.0.1',
      port: server.port,
      username: 'tester',
      auth: 'password' as const,
      keyPath: null
    }
    const stop = new AbortController()
    const reg = askpass.register(
      askpassVia(target, {
        secret: async () => {
          stop.abort()
          return null
        }
      })
    )
    const t0 = Date.now()
    await expect(
      openSystemSftp(
        ssh!,
        ['-F', 'NUL', '-o', `UserKnownHostsFile=${known}`, ...systemSshArgs(target, 'sftp')],
        reg.env,
        reg.release,
        undefined,
        stop.signal,
        reg.cwd
      )
    ).rejects.toThrow('cancelled')
    expect(Date.now() - t0).toBeLessThan(10000)
  }, 30000)

  it('SOCKS5 and HTTP proxies: the key check and SFTP both go through the proxy', async () => {
    const seen: string[] = []
    const { socks, http } = testProxies(seen)
    const ports = { socks5: await listenOn(socks), http: await listenOn(http) }
    const helper = proxyHelper(helpers)
    try {
      for (const type of ['socks5', 'http'] as const) {
        // A name only the proxy knows: a direct connection could not find it.
        const host = `files-${type}.behind-proxy.test`
        const known = path.join(root, `known_${type}`)
        const target = {
          host,
          port: server.port,
          username: 'tester',
          auth: 'password' as const,
          keyPath: null,
          proxy: { type, host: '127.0.0.1', port: ports[type] }
        }
        await trustForOpenSsh(target, {
          keygen: keygenFor(ssh!),
          file: known,
          probe: async (h, p) => probeHostKey(h, p, 10000, await openProxy(target.proxy, h, p)),
          decide: async () => true
        })
        const reg = askpass.register(askpassVia(target, { secret: async () => 'pw-123' }))
        const sftp = await openSystemSftp(
          ssh!,
          [
            '-F',
            'NUL',
            '-o',
            `UserKnownHostsFile=${known}`,
            ...systemSshArgs(target, 'sftp', undefined, helper)
          ],
          { ...reg.env, ...PROXY_HELPER_ENV },
          reg.release,
          undefined,
          undefined,
          reg.cwd
        )
        const list = await new Promise<string[]>((resolve, reject) =>
          sftp.readdir('/home', (err, l) => (err ? reject(err) : resolve(l.map((e) => e.filename))))
        )
        expect(list).toContain('hello.txt')
        const closed = new Promise<void>((r) => sftp.once('close', () => r()))
        sftp.end()
        await closed
        // Once for the key check, once for ssh.exe.
        expect(
          seen.filter((x) => x === `${type === 'socks5' ? 'socks' : 'http'} ${host}:${server.port}`)
        ).toHaveLength(2)
      }
    } finally {
      socks.close()
      http.close()
    }
  }, 60000)
})

describe('names cmd.exe would read as a command', () => {
  it.each(['x"&calc&"', 'a|b', 'a>b', 'a^b'])('%s is refused as host, user or jump', (bad) => {
    expect(() => systemSshArgs({ ...base, host: bad }, 'sftp')).toThrow('INVALID_ARGS')
    expect(() => systemSshArgs({ ...base, username: bad }, 'sftp')).toThrow('INVALID_ARGS')
    expect(() => systemSshArgs({ ...base, jump: { ...base, host: bad } }, 'sftp')).toThrow(
      'INVALID_ARGS'
    )
  })
  it.each(['a$(id)', 'a`id`', "a';id;'", 'a;id'])(
    '%s, which /bin/sh would run, is refused',
    (bad) => {
      const helper = proxyHelper('/app/helpers', '/app/fuyplex')
      const proxy = { type: 'socks5' as const, host: bad, port: 1080 }
      expect(() => systemSshArgs({ ...base, proxy }, 'sftp', undefined, helper)).toThrow(
        'INVALID_ARGS'
      )
      expect(() => systemSshArgs({ ...base, host: bad }, 'sftp')).toThrow('INVALID_ARGS')
      expect(() => systemSshArgs({ ...base, jump: { ...base, host: bad } }, 'sftp')).toThrow(
        'INVALID_ARGS'
      )
    }
  )
  it('IPv6 and ordinary names stay fine', () => {
    for (const host of ['::1', 'fe80::1%eth0', 'my_host-1.example.com'])
      expect(systemSshArgs({ ...base, host }, 'sftp')).toContain(host)
  })
  it('a Windows domain user is a fine name', () => {
    expect(systemSshArgs({ ...base, username: 'CORP\\ops' }, 'sftp')).toContain('CORP\\ops')
  })
})

describe('who gets the password manager secret', () => {
  const t = { host: 'target', port: 22, username: 'me' }
  const answer = (prompt: string, jump?: unknown): Promise<string | null> =>
    askpassVia(
      { ...t, jump },
      { secret: async () => 'dialog' },
      async () => 'manager'
    )({
      prompt,
      hint: null
    } as never)
  it('a jump host only the ssh config names does not', async () => {
    expect(await answer("me@jumphost's password: ")).toBe('dialog')
    expect(await answer('(me@jumphost) Password: ')).toBe('dialog')
    expect(await answer("(me@jumphost) me@target's password: ")).toBe('dialog')
    expect(await answer('Password: ')).toBe('dialog')
  })
  it('the server itself and a key file do', async () => {
    expect(await answer("me@target's password: ")).toBe('manager')
    expect(await answer('(me@target) Password: ')).toBe('manager')
    expect(await answer("Enter passphrase for key 'C:\\\\k\\\\id': ")).toBe('manager')
    expect(await answer("Enter passphrase for key 'C:\\\\k\\\\id': ", {})).toBe('dialog')
  })
})

describe('an ssh inside ProxyCommand', () => {
  it('starts without askpass, whatever the command is called: a script may run ssh', () => {
    const env = { SystemRoot: 'C:\\Windows' }
    expect(proxyWithoutAskpass('C:/Win/ssh.exe -W %h:%p a/b', env)).toBe(
      'C:\\Windows\\System32\\cmd.exe /d /c set "SSH_ASKPASS=NUL" & set "FUYPLEX_ASKPASS_TOKEN=" & set "FUYPLEX_ASKPASS_PIPE=" & C:\\Win\\ssh.exe -W %h:%p a/b'
    )
    expect(proxyWithoutAskpass('C:\\tools\\hop.cmd %h %p', env)).toBe(
      'C:\\Windows\\System32\\cmd.exe /d /c set "SSH_ASKPASS=NUL" & set "FUYPLEX_ASKPASS_TOKEN=" & set "FUYPLEX_ASKPASS_PIPE=" & C:\\tools\\hop.cmd %h %p'
    )
  })
  it("Fuyplex's own proxy helper asks nothing and starts as it is", () => {
    const own = proxyHelper('C:\\app\\helpers', 'C:\\app\\Fuyplex.exe')
    const command = `"${own.node}" "${own.script}" socks5 p 1080 %h %p`
    expect(proxyWithoutAskpass(command, { SystemRoot: 'C:\\Windows' }, own)).toBe(command)
    expect(proxyWithoutAskpass(`x.cmd "${own.script}"`, {}, own)).toContain('SSH_ASKPASS=NUL')
  })
})

// A server writes the keyboard-interactive question. cmd.exe, which starts askpass.cmd,
// would run what follows a quote and an ampersand in it.
describe.runIf(ssh !== null)('a server cannot run commands through its question', () => {
  let root: string
  let helpers: string
  let askpass: AskpassServer
  const servers: Server[] = []
  let ports: { jump: number; target: number }
  const seen: string[] = []

  beforeAll(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-evil-'))
    helpers = path.join(root, 'helpers')
    fs.cpSync('resources/helpers', helpers, { recursive: true })
    // The shipped config, without the lines that read this user's own files.
    const conf = path.join(helpers, 'askpass.sshconfig')
    fs.writeFileSync(
      conf,
      fs.readFileSync(conf, 'utf8').replace(/^Include .*$/gm, '') +
        '\nStrictHostKeyChecking no\nUserKnownHostsFile NUL\n'
    )
    askpass = new AskpassServer(helpers)
    const start = (name: string): Promise<number> =>
      new Promise((resolve) => {
        const key = ed25519Pair().private
        const srv = new Server({ hostKeys: [key] }, (c) => {
          c.on('error', () => {})
          c.on('authentication', (ctx) => {
            seen.push(`${name} ${ctx.method}`)
            if (ctx.method === 'keyboard-interactive')
              return ctx.prompt([{ prompt: 'x" & echo hi>pwned.txt & "', echo: false }], () =>
                ctx.accept()
              )
            if (ctx.method === 'password' && ctx.password === 'pw-123') return ctx.accept()
            ctx.reject(['keyboard-interactive', 'password'])
          })
          c.on('ready', () =>
            c.on('tcpip', (accept, _r, info) => {
              const ch = accept()
              const up = net.connect(info.destPort, info.destIP)
              up.on('error', () => {})
              ch.on('error', () => {})
              up.pipe(ch).pipe(up)
            })
          )
        })
        servers.push(srv)
        srv.listen(0, '127.0.0.1', () => resolve((srv.address() as net.AddressInfo).port))
      })
    ports = { jump: await start('jump'), target: await start('target') }
  })
  afterAll(async () => {
    askpass.close()
    for (const s of servers) s.close()
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  })

  const run = async (more: Partial<SystemSshTarget>): Promise<void> => {
    seen.length = 0
    const t: SystemSshTarget = {
      host: '127.0.0.1',
      port: ports.target,
      username: 'tester',
      auth: 'password',
      keyPath: null,
      ...more
    }
    // The host key does not matter here; everything else is what SFTP uses.
    const own = systemSshArgs(t, 'sftp').map((a) => a.replace('Checking=yes', 'Checking=no'))
    const args = await withoutProxyAskpass(ssh!, [...ASKPASS_ARGS, ...own], helpers)
    const reg = askpass.register(askpassVia(t, { secret: async () => 'pw-123' }))
    // These servers have no SFTP: ssh ends after the login.
    await openSystemSftp(ssh!, args, reg.env, reg.release, undefined, undefined, reg.cwd).catch(
      () => {}
    )
    expect(fs.readdirSync(helpers)).not.toContain('pwned.txt')
    expect(
      seen.filter((x) => x.endsWith('keyboard-interactive') && x.startsWith('target'))
    ).toEqual([])
  }

  it('asked directly', async () => {
    await run({})
    expect(seen).toContain('target password')
  }, 20000)

  it('asked by a jump host', async () => {
    const jump = { host: '127.0.0.1', port: ports.jump, username: 'tester', auth: 'password' }
    await run({ jump: { ...jump, keyPath: null } as SystemSshTarget })
    expect(seen).toContain('jump password')
    expect(seen).toContain('target password')
  }, 20000)

  it('asked by a server behind an ssh in ProxyCommand', async () => {
    const command = `${ssh} -F NUL -o StrictHostKeyChecking=no -o UserKnownHostsFile=NUL -l tester -p ${ports.jump} -W %h:%p 127.0.0.1`
    await run({ proxy: { type: 'command', command } as SystemSshTarget['proxy'] })
    // It got there; its question had no askpass to go to.
    expect(seen).toContain('jump none')
  }, 20000)
})

describe('known_hosts lines', () => {
  it('port 22 uses the bare name, others [host]:port; the type comes from the key', () => {
    const blob = Buffer.concat([
      Buffer.from([0, 0, 0, 11]),
      Buffer.from('ssh-ed25519'),
      Buffer.alloc(36)
    ])
    expect(knownHostsLine('db', 22, blob)).toMatch(/^db ssh-ed25519 AAAAC3/)
    expect(knownHostsLine('db', 2222, blob)).toMatch(/^\[db\]:2222 ssh-ed25519 /)
  })
})

describe('askpass with a password manager', () => {
  const t = { host: 'h', port: 22 }
  test('the first hidden question is answered by the manager, a second one by the dialog', async () => {
    const ui = vi.fn(async () => 'typed')
    const ask = askpassVia(t, { secret: ui }, async () => 'from-vault')
    expect(await ask({ prompt: "root@h's password: ", confirm: false })).toBe('from-vault')
    expect(ui).not.toHaveBeenCalled()
    expect(await ask({ prompt: "root@h's password: ", confirm: false })).toBe('typed')
  })

  test('without a user name another host still gets nothing', async () => {
    const ui = vi.fn(async () => 'typed')
    const from = vi.fn(async () => 'from-vault')
    const ask = askpassVia(t, { secret: ui }, from)
    expect(await ask({ prompt: "root@other's password: ", confirm: false })).toBe('typed')
    expect(await ask({ prompt: "root@x@h.evil's password: ", confirm: false })).toBe('typed')
    expect(from).not.toHaveBeenCalled()
  })

  test('a manager failure falls back to the dialog and says why', async () => {
    const ui = vi.fn(async () => 'typed')
    const ask = askpassVia(t, { secret: ui }, async () => {
      throw new Error('Bitwarden: no item "x".')
    })
    expect(await ask({ prompt: 'Enter passphrase for key: ', confirm: false })).toBe('typed')
    expect(ui).toHaveBeenCalledWith(
      expect.objectContaining({ prompt: expect.stringContaining('password manager: Bitwarden') })
    )
  })

  test("behind a jump host only the target's own password question gets the secret", async () => {
    const ui = vi.fn(async () => 'typed')
    const from = vi.fn(async () => 'from-vault')
    const ask = askpassVia(
      { host: 'db.corp', port: 22, username: 'ops', jump: { host: 'bastion' } },
      { secret: ui },
      from
    )
    expect(await ask({ prompt: "ops@bastion's password: ", confirm: false })).toBe('typed')
    expect(await ask({ prompt: 'Enter passphrase for key: ', confirm: false })).toBe('typed')
    expect(from).not.toHaveBeenCalled()
    expect(await ask({ prompt: "ops@db.corp's password: ", confirm: false })).toBe('from-vault')
  })

  test('a security key PIN is never taken from the manager', async () => {
    const ui = vi.fn(async () => '1234')
    const from = vi.fn(async () => 'x')
    const ask = askpassVia(t, { secret: ui }, from)
    expect(await ask({ prompt: 'Enter PIN for ECDSA-SK key: ', confirm: false })).toBe('1234')
    expect(from).not.toHaveBeenCalled()
  })
})
