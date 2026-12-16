import net from 'node:net'
import { describe, expect, it } from 'vitest'
import {
  BROKER_SWITCH,
  brokerLaunchScript,
  createElevatedSession,
  encode,
  isBrokerPipe,
  lineReader,
  newPipe,
  type SpawnSpec
} from '../../src/main/sessions/elevatedPty'
import {
  brokerArgs,
  isSpawnSpec,
  runAdminBroker,
  type PtyLike
} from '../../src/main/sessions/adminBroker'
import { ADMIN_DECLINED_EXIT } from '../../src/shared/shells'

const spec: SpawnSpec = {
  file: 'C:\\Windows\\System32\\cmd.exe',
  args: ['/k', 'prompt $G'],
  cwd: 'C:\\Users\\me',
  env: { TERM: 'xterm-256color' },
  cols: 80,
  rows: 24
}

/** A pty that echoes input and records what it was asked to do. */
function fakePty(): { pty: PtyLike; log: string[]; exit(code: number): void } {
  const log: string[] = []
  let onData: (d: string) => void = () => {}
  let onExit: (e: { exitCode: number }) => void = () => {}
  return {
    log,
    exit: (code) => onExit({ exitCode: code }),
    pty: {
      onData: (cb) => {
        onData = cb
        setTimeout(() => cb('ready> '), 5)
      },
      onExit: (cb) => {
        onExit = cb
      },
      write: (d) => {
        log.push(`write ${d}`)
        onData(`echo:${d}`)
      },
      resize: (c, r) => log.push(`resize ${c}x${r}`),
      kill: () => log.push('kill')
    }
  }
}

/** Session whose launch runs the broker in this process, as UAC would start it. */
function inProcess(fake = fakePty()): {
  session: ReturnType<typeof createElevatedSession>
  fake: ReturnType<typeof fakePty>
  spawned: SpawnSpec[]
  broker: Promise<number> | null
} {
  const spawned: SpawnSpec[] = []
  const out = {
    fake,
    spawned,
    broker: null as Promise<number> | null,
    session: createElevatedSession(spec, {
      launch: async (args) => {
        out.broker = runAdminBroker(['Fuyplex.exe', ...args], (s) => {
          spawned.push(s)
          return fake.pty
        })
        return 0
      }
    })
  }
  return out
}

const collect = (s: ReturnType<typeof createElevatedSession>): { text: () => string } => {
  let all = ''
  s.onData((d) => (all += d))
  return { text: () => all }
}
const until = async (f: () => boolean, ms = 3000): Promise<void> => {
  const end = Date.now() + ms
  while (!f()) {
    if (Date.now() > end) throw new Error('timed out')
    await new Promise((r) => setTimeout(r, 10))
  }
}

describe('admin broker round trip', () => {
  it('starts the shell it is sent and relays both ways', async () => {
    const r = inProcess()
    const out = collect(r.session)
    r.session.write('typed during UAC\r')
    await until(() => out.text().includes('ready> '))
    expect(out.text()).toContain('waiting for administrator approval')
    expect(r.spawned).toEqual([spec])
    await until(() => out.text().includes('echo:typed during UAC'))
    r.session.write('dir\r')
    r.session.resize(120, 40)
    await until(() => r.fake.log.includes('resize 120x40'))
    await until(() => out.text().includes('echo:dir'))
    let code: number | null | undefined
    r.session.onExit((c) => (code = c))
    r.fake.exit(7)
    await until(() => code !== undefined)
    expect(code).toBe(7)
    await expect(r.broker).resolves.toBe(0)
  })

  it('closing the tab kills the shell', async () => {
    const r = inProcess()
    const out = collect(r.session)
    await until(() => out.text().includes('ready> '))
    r.session.close()
    await until(() => r.fake.log.includes('kill'))
    await expect(r.broker).resolves.toBe(0)
  })

  it('a declined UAC prompt ends the session with a message', async () => {
    const s = createElevatedSession(spec, { launch: async () => 3 })
    const out = collect(s)
    let code: number | null | undefined
    s.onExit((c) => (code = c))
    await until(() => code !== undefined)
    expect(code).toBe(ADMIN_DECLINED_EXIT)
    expect(out.text()).toContain('administrator terminal cancelled')
  })

  it('gives up when the broker never connects', async () => {
    const s = createElevatedSession(spec, { launch: async () => 0, connectTimeoutMs: 50 })
    const out = collect(s)
    let code: number | null | undefined
    s.onExit((c) => (code = c))
    await until(() => code !== undefined)
    // No exit code: the tab stays open with the message.
    expect(code).toBeNull()
    expect(out.text()).toContain('did not start in time')
  })

  it('drops a client with the wrong token and still serves the broker', async () => {
    const pipe = newPipe()
    const fake = fakePty()
    let broker: Promise<number> | null = null
    let strangerGot = ''
    let strangerClosed = false
    const s = createElevatedSession(spec, {
      pipe,
      launch: async (args) => {
        // Someone else connects first with a made-up token.
        const stranger = net.connect(pipe, () =>
          stranger.write(encode({ t: 'hello', token: 'f'.repeat(64) }))
        )
        stranger.on('data', (d) => (strangerGot += d.toString()))
        stranger.on('error', () => {})
        stranger.on('close', () => (strangerClosed = true))
        await until(() => strangerClosed)
        broker = runAdminBroker(['x', ...args], () => fake.pty)
        return 0
      }
    })
    const out = collect(s)
    await until(() => out.text().includes('ready> '))
    expect(strangerGot).toBe('')
    s.close()
    await expect(broker).resolves.toBe(0)
  })

  it('accepts no second client once the broker is in', async () => {
    const pipe = newPipe()
    const s = createElevatedSession(spec, {
      pipe,
      launch: async (args) => {
        void runAdminBroker(['x', ...args], () => fakePty().pty)
        return 0
      }
    })
    const out = collect(s)
    await until(() => out.text().includes('ready> '))
    // Windows keeps a busy pipe waiting and Unix refuses it: either way no one else gets in.
    const reached = await new Promise<boolean>((resolve) => {
      const c = net.connect(pipe)
      const t = setTimeout(() => {
        c.destroy()
        resolve(false)
      }, 700)
      c.on('data', () => {
        clearTimeout(t)
        resolve(true)
      })
      c.on('connect', () => c.write(encode({ t: 'hello', token: 'a'.repeat(64) })))
      c.on('error', () => {
        clearTimeout(t)
        resolve(false)
      })
    })
    expect(reached).toBe(false)
    s.close()
  })
})

describe('broker arguments and messages', () => {
  it('needs a Fuyplex pipe name and a token', () => {
    const pipe = newPipe('win32')
    const token = 'ab'.repeat(32)
    expect(brokerArgs(['Fuyplex.exe', BROKER_SWITCH, pipe, token])).toEqual({ pipe, token })
    expect(brokerArgs(['Fuyplex.exe', BROKER_SWITCH, '\\\\.\\pipe\\other', token])).toBeNull()
    expect(brokerArgs(['Fuyplex.exe', BROKER_SWITCH, pipe, 'short'])).toBeNull()
    expect(brokerArgs(['Fuyplex.exe'])).toBeNull()
    expect(isBrokerPipe(newPipe('linux'))).toBe(true)
    expect(isBrokerPipe('/tmp/evil.sock')).toBe(false)
  })
  it('a broker with bad arguments ends without connecting', async () => {
    await expect(
      runAdminBroker(['x', BROKER_SWITCH, 'nope', 'nope'], () => fakePty().pty)
    ).resolves.toBe(2)
  })
  it('checks the spawn message', () => {
    expect(isSpawnSpec(spec)).toBe(true)
    expect(isSpawnSpec({ ...spec, args: [1] })).toBe(false)
    expect(isSpawnSpec({ ...spec, env: { A: 1 } })).toBe(false)
    expect(isSpawnSpec({ ...spec, cols: 0 })).toBe(false)
    expect(isSpawnSpec({ ...spec, file: '' })).toBe(false)
  })
  it('reads JSON lines split across chunks and stops on garbage', () => {
    const got: unknown[] = []
    let bad = 0
    const read = lineReader(
      (m) => got.push(m),
      () => bad++
    )
    read('{"t":"da')
    read('ta","d":"x"}\n{"t":"exit","code":0}\n')
    expect(got).toEqual([
      { t: 'data', d: 'x' },
      { t: 'exit', code: 0 }
    ])
    read('not json\n')
    read('{"t":"data","d":"y"}\n')
    expect(bad).toBe(1)
    expect(got).toHaveLength(2)
  })
  it('the launch script starts Fuyplex hidden through RunAs', () => {
    const s = brokerLaunchScript('C:\\Program Files\\Fuyplex\\Fuyplex.exe', [
      BROKER_SWITCH,
      '\\\\.\\pipe\\fuyplex-admin-00',
      'ab'
    ])
    expect(s).toContain("$p.FileName = 'C:\\Program Files\\Fuyplex\\Fuyplex.exe'")
    expect(s).toContain("$p.Verb = 'runas'")
    expect(s).toContain("$p.WindowStyle = 'Hidden'")
    expect(s).toContain(`$p.Arguments = '${BROKER_SWITCH} \\\\.\\pipe\\fuyplex-admin-00 ab'`)
    expect(brokerLaunchScript('x.exe', [], false)).not.toContain('runas')
  })
})
