import { describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { parseCliArgs, parseCliRequest, remoteCliCommand } from '../../src/shared/cli'
import { DEFAULT_SETTINGS } from '../../src/shared/settingsDefaults'
import type { Host, Settings } from '../../src/shared/types'
import type { Policy } from '../../src/main/policy'
import { CliService, type CliAudit } from '../../src/main/cli/service'
import { runSshCli, type Connector } from '../../src/main/cli/sshExec'
import type { SshTarget } from '../../src/main/sessions/ssh'

const host: Host = {
  id: 'allowed',
  name: 'test',
  protocol: 'ssh',
  host: 'example.invalid',
  port: 22,
  username: 'demo',
  group: null,
  auth: 'password',
  keyPath: null,
  hasSecret: true,
  jumpHostId: null,
  forwards: [],
  hotkey: null,
  x11: false,
  agentForward: false,
  systemSsh: false,
  serial: null,
  tag: null,
  proxy: null,
  vault: null,
  elevate: 'sudo',
  hasRootSecret: false
}
const req = {
  kind: 'exec' as const,
  host: 'test',
  args: ['whoami'],
  timeout: 30,
  retries: 2,
  elevate: false
}
function fixture(): {
  service: CliService
  settings: Settings
  state: { locked: boolean; policy: Policy; scope: string[] | null }
  execute: ReturnType<typeof vi.fn>
  audit: CliAudit[]
  hosts: Host[]
} {
  const settings = {
    ...DEFAULT_SETTINGS,
    cliEnabled: false,
    cliHostIds: ['allowed'],
    cliElevateHostIds: []
  }
  const state = { locked: false, policy: {} as Policy, scope: null as string[] | null }
  const audit: CliAudit[] = []
  const execute = vi.fn(async () => ({
    ok: true as const,
    exitCode: 7,
    stdout: 'YWJj',
    stderr: 'ZGVm'
  }))
  const hosts = [{ ...host }, { ...host, id: 'other', name: 'other' }]
  const service = new CliService({
    settings: () => settings,
    locked: () => state.locked,
    policy: () => state.policy,
    hosts: () => hosts,
    scope: () => state.scope,
    audit: (e) => audit.push(e),
    execute
  })
  return { service, settings, state, execute, audit, hosts }
}

describe('CLI arguments', () => {
  it('validates options and preserves arguments with spaces and quotes', () => {
    expect(
      parseCliArgs([
        'exec',
        'test',
        '--json',
        '--timeout',
        '30',
        '--retry',
        '2',
        '--',
        'echo',
        "a'b c"
      ])
    ).toEqual({
      request: { ...req, args: ['echo', "a'b c"] },
      json: true
    })
    expect(remoteCliCommand(['echo', "a'b c"], false)).toBe("'echo' 'a'\\''b c'")
    expect(remoteCliCommand(['whoami'], true)).toMatch(/^sudo -n -- sh -c /)
    expect(parseCliArgs(['hosts', '--json'])).toEqual({ request: { kind: 'hosts' }, json: true })
    for (const bad of [
      ['exec', 'test', 'whoami'],
      ['exec', 'test', '--timeout', '0', '--', 'whoami'],
      ['exec', 'test', '--retry', '3', '--', 'whoami'],
      ['exec', 'test', '--elevate', '--no-elevate', '--', 'whoami'],
      ['exec', 'test', '--', ''],
      ['exec', 'test', '--', 'echo\0x']
    ])
      expect(parseCliArgs(bad)).toBeNull()
    expect(parseCliRequest({ ...req, elevate: 'yes' })).toBeNull()
    expect(parseCliRequest({ ...req, secret: 'secret' })).toBeNull()
  })
})

describe('CLI authorization and audit', () => {
  it('defaults off; lock, policy, unknown and unapproved targets never dispatch', async () => {
    const f = fixture()
    expect(await f.service.run(req)).toEqual({ ok: false, code: 'CLI_DISABLED' })
    f.settings.cliEnabled = true
    f.state.locked = true
    expect(await f.service.run(req)).toEqual({ ok: false, code: 'LOCKED' })
    f.state.locked = false
    f.state.policy = { disableCli: true }
    expect(await f.service.run(req)).toEqual({ ok: false, code: 'CLI_DISABLED' })
    f.state.policy = { requireSessionLogging: true }
    expect(await f.service.run(req)).toEqual({ ok: false, code: 'POLICY_DENIED' })
    f.state.policy = {}
    expect(await f.service.run({ ...req, host: 'other' })).toEqual({
      ok: false,
      code: 'HOST_NOT_ALLOWED'
    })
    expect(await f.service.run({ ...req, elevate: true })).toEqual({
      ok: false,
      code: 'ELEVATION_NOT_ALLOWED'
    })
    f.hosts[0].username = 'root'
    expect(await f.service.run(req)).toEqual({ ok: false, code: 'ELEVATION_NOT_ALLOWED' })
    f.hosts[0].username = 'demo'
    f.state.scope = ['in-scope.invalid']
    expect(await f.service.run(req)).toEqual({ ok: false, code: 'POLICY_DENIED' })
    expect(f.execute).not.toHaveBeenCalled()
    expect(f.audit).toHaveLength(0)
  })
  it('lists only allowed non-sensitive fields and logs a keyed digest not raw args or output', async () => {
    const f = fixture()
    f.settings.cliEnabled = true
    expect(await f.service.run({ kind: 'hosts' })).toEqual({
      ok: true,
      hosts: [{ id: 'allowed', name: 'test' }]
    })
    const secret = 'secret-argument'
    expect(await f.service.run({ ...req, args: ['echo', secret] })).toEqual({
      ok: true,
      exitCode: 7,
      stdout: 'YWJj',
      stderr: 'ZGVm'
    })
    expect(f.audit.map((a) => a.event)).toEqual(['attempt', 'result'])
    expect(JSON.stringify(f.audit)).not.toContain(secret)
    expect(JSON.stringify(f.audit)).not.toContain('YWJj')
    expect(f.audit[0].commandHmacSha256).toMatch(/^[a-f0-9]{64}$/)
    expect(f.audit[0].commandHmacSha256).toBe(f.audit[1].commandHmacSha256)
    f.settings.cliElevateHostIds = ['allowed']
    await f.service.run({ ...req, elevate: true })
    expect(f.execute.mock.calls[1][1]).toMatch(/^sudo -n -- sh -c /)
  })
  it('rejects unsupported authentication, guarded production and jump hosts', async () => {
    const f = fixture()
    f.settings.cliEnabled = true
    f.hosts[0].vault = { kind: 'bitwarden', item: 'x' }
    expect(await f.service.run(req)).toEqual({ ok: false, code: 'UNSUPPORTED_HOST' })
    f.hosts[0].vault = null
    f.hosts[0].tag = 'prod'
    expect(await f.service.run(req)).toEqual({ ok: false, code: 'POLICY_DENIED' })
    f.hosts[0].tag = null
    f.hosts[0].jumpHostId = 'other'
    expect(await f.service.run(req)).toEqual({ ok: false, code: 'UNSUPPORTED_HOST' })
    expect(f.execute).not.toHaveBeenCalled()
  })
})

describe('noninteractive SSH exec', () => {
  const target: SshTarget = {
    host: 'example.invalid',
    port: 22,
    username: 'demo',
    auth: 'password',
    keyPath: null,
    secret: 'unit-secret',
    agentForward: true
  }
  const deps = { knownHosts: {} as never, readFile: () => Buffer.alloc(0) }
  it('separates bytes and exit status, disables forwarding and root prompts', async () => {
    const connector = vi.fn<Connector>((t, _d, events) => {
      expect(t.agentForward).toBe(false)
      expect(t.elevate).toBeNull()
      const ch = Object.assign(new EventEmitter(), {
        stderr: new EventEmitter(),
        end: vi.fn(),
        close: vi.fn()
      })
      const exec = vi.fn((_cmd, _opts, cb) => {
        cb(null, ch)
        ch.emit('data', Buffer.from([0, 255, 10]))
        ch.stderr.emit('data', Buffer.from('warn'))
        ch.emit('exit', 9)
        ch.emit('close')
      })
      queueMicrotask(() => events.ready({ exec } as never))
      return { finish: vi.fn(), fail: vi.fn(), isFinished: () => false }
    })
    expect(
      await runSshCli(
        target,
        deps,
        'whoami',
        req,
        new AbortController().signal,
        () => true,
        connector
      )
    ).toEqual({
      ok: true,
      exitCode: 9,
      stdout: Buffer.from([0, 255, 10]).toString('base64'),
      stderr: Buffer.from('warn').toString('base64')
    })
  })
  it('retries pre-dispatch transport failure; never repeats after exec was sent', async () => {
    let calls = 0
    const connector = vi.fn<Connector>((_t, _d, events) => {
      calls++
      queueMicrotask(() => {
        if (calls === 1) events.error('connection refused')
        else
          events.ready({
            exec: (_cmd: unknown, _opts: unknown, cb: (e: Error) => void) => cb(new Error('lost'))
          } as never)
      })
      return { finish: vi.fn(), fail: vi.fn(), isFinished: () => false }
    })
    expect(
      await runSshCli(
        target,
        deps,
        'whoami',
        req,
        new AbortController().signal,
        () => true,
        connector
      )
    ).toEqual({ ok: false, code: 'DISCONNECTED_AFTER_SEND' })
    expect(calls).toBe(2)
  })
  it('refuses unknown host keys and auth prompts without retry or UI', async () => {
    const key = vi.fn<Connector>((_t, d, events) => {
      queueMicrotask(async () => {
        expect(
          await d.prompts.verifyHostKey({
            host: 'example.invalid',
            port: 22,
            fingerprint: 'x',
            kind: 'new',
            previous: null
          })
        ).toBe(false)
        events.error('connection closed')
      })
      return { finish: vi.fn(), fail: vi.fn(), isFinished: () => false }
    })
    expect(
      await runSshCli(target, deps, 'whoami', req, new AbortController().signal, () => true, key)
    ).toEqual({ ok: false, code: 'HOST_KEY_REFUSED' })
    expect(key).toHaveBeenCalledTimes(1)
    const ask = vi.fn<Connector>((_t, d, events) => {
      queueMicrotask(async () => {
        expect(
          await d.prompts.askSecret({ title: 'Password', prompt: 'Password', echo: false })
        ).toBeNull()
        events.error('connection closed')
      })
      return { finish: vi.fn(), fail: vi.fn(), isFinished: () => false }
    })
    expect(
      await runSshCli(target, deps, 'whoami', req, new AbortController().signal, () => true, ask)
    ).toEqual({ ok: false, code: 'INTERACTION_REQUIRED' })
    expect(ask).toHaveBeenCalledTimes(1)
  })
})
