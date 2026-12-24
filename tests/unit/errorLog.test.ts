import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ErrorLog, cleanError, maskServers } from '../../src/main/errorLog'

let dir: string
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-errlog-'))
})
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

const at = new Date('2026-12-07T10:00:00Z')

describe('local error report', () => {
  it('keeps an entry per error, newest last, with where it happened', () => {
    const log = new ErrorLog(
      dir,
      () => true,
      () => at
    )
    log.record('main', new Error('boom'))
    log.record('window', { message: 'render failed', stack: 'at App (App.tsx:1:2)' })
    const e = log.entries()
    expect(e.map((x) => x.source)).toEqual(['main', 'window'])
    expect(e[0]).toMatchObject({ at: at.toISOString(), message: 'boom' })
    expect(e[1].stack).toContain('App.tsx')
  })

  it('records nothing while the user has it turned off', () => {
    let on = false
    const log = new ErrorLog(
      dir,
      () => on,
      () => at
    )
    log.record('main', new Error('hidden'))
    expect(log.entries()).toEqual([])
    on = true
    log.record('main', new Error('kept'))
    expect(log.entries()).toHaveLength(1)
  })

  it('never keeps secrets or the user folder', () => {
    const home = os.homedir()
    const c = cleanError(
      {
        message:
          'login failed for https://ops:hunter2@db.example/ with token ghp_' + 'a'.repeat(36),
        stack: `at x (${path.join(home, 'secret', 'file.js')}:1:1)`
      },
      home
    )
    expect(c.message).not.toContain('hunter2')
    expect(c.message).not.toContain('ghp_aaaa')
    expect(c.stack).not.toContain(home)
    expect(c.stack).toContain('%USERPROFILE%')
  })

  it.each([
    ['getaddrinfo ENOTFOUND db.corp.example', 'getaddrinfo ENOTFOUND [address]'],
    ['connect ECONNREFUSED 10.1.2.3:22', 'connect ECONNREFUSED [address]'],
    ['no route to 10.1.2.3:22.', 'no route to [address]:22.'],
    ['bad peer fe80::1ff:fe23:4567:890a here', 'bad peer [address] here'],
    ['peer [2001:db8::7]:22', 'peer [[address]]:22'],
    ['login root@db.corp.example failed', 'login [address] failed'],
    ['GET https://u:p@git.corp.example:8443/x', 'GET [address]/x'],
    ['host Edge-FW01 is gone', 'host [address] is gone'],
    ['peer fe80::1: reset', 'peer [address]: reset'],
    ['peer fe80::1.', 'peer [address].'],
    ['net 2001:db8:: down', 'net [address] down'],
    ['node:fe80::1', 'node:[address]'],
    ['open ssh://bob:p/ss@db.corp.example now', 'open ssh://[address] now'],
    ['open \\\\edge-fw01\\share', 'open \\\\[address]\\share']
  ])('masks server names and addresses: %s', (text, want) => {
    expect(maskServers(text, ['edge-fw01']).replace('https://', '')).toBe(want)
  })

  it('leaves code positions readable', () => {
    for (const s of [
      'at v8::Foo (a.js:12:34)',
      'at x (file:///C:/app/node_modules/@xterm/xterm/lib/xterm.js:1:200)',
      'at y (/opt/.pnpm/foo@1.2.3/index.js:3:4)',
      'at 12:34:56, version 44.11.5',
      'my-edge-fw01-tool'
    ])
      expect(maskServers(s, ['edge-fw01'])).toBe(s)
  })

  it("a server named like one of Fuyplex's own folders does not hide the code position", () => {
    const at = 'at x (%USERPROFILE%\\resources\\app.asar\\out\\main\\index.js:1:2)'
    expect(maskServers(at, ['main', 'app'])).toBe(at)
    expect(maskServers('lost main, \\\\app\\c$', ['main', 'app'])).toBe(
      'lost [address], \\\\[address]\\c$'
    )
  })

  it('a huge message does not block the app', () => {
    const t = Date.now()
    cleanError({ message: ':'.repeat(2_000_000), stack: 'a:'.repeat(1_000_000) })
    expect(Date.now() - t).toBeLessThan(2000)
  })

  it('the report masks servers in entries of older versions too', () => {
    const log = new ErrorLog(
      dir,
      () => true,
      () => at
    )
    log.record('main', new Error('lost edge-fw01'))
    log.servers = () => ['edge-fw01']
    expect(log.report({ version: '1', os: 'w', electron: '1' })).not.toContain('edge-fw01')
  })

  it('stays small: the file rolls over and a storm of the same error is counted once', () => {
    const log = new ErrorLog(
      dir,
      () => true,
      () => at,
      2000
    )
    for (let i = 0; i < 50; i++) log.record('main', new Error('same'))
    expect(log.entries()).toHaveLength(1)
    expect(log.entries()[0].repeats).toBe(49)
    for (let i = 0; i < 100; i++)
      log.record('main', new Error('different ' + i + ' ' + 'x'.repeat(40)))
    const size = fs.statSync(path.join(dir, 'errors.log')).size
    expect(size).toBeLessThanOrEqual(2000 + 600)
    expect(fs.existsSync(path.join(dir, 'errors.old.log'))).toBe(true)
  })

  it('the report has the facts support needs and can be cleared', () => {
    const log = new ErrorLog(
      dir,
      () => true,
      () => at
    )
    log.record('gpu', { message: 'GPU process gone (crashed, code 3)' })
    const r = log.report({ version: '0.6.0', os: 'Windows 10.0.22631', electron: '44.7.2' })
    expect(r).toContain('Fuyplex 0.6.0')
    expect(r).toContain('Windows 10.0.22631')
    expect(r).toContain('GPU process gone')
    log.clear()
    expect(log.entries()).toEqual([])
  })
})
