import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ErrorLog, cleanError } from '../../src/main/errorLog'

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
