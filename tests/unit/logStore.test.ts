import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import {
  MAX_READ,
  isLogName,
  listLogs,
  pruneLogs,
  readLog,
  retentionMs
} from '../../src/main/sessions/logStore'
import { logFileName } from '../../src/main/sessions/sessionLog'

const DAY = 24 * 60 * 60 * 1000
let dir: string
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-logs-'))
})
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

/** A log file last written `ageDays` ago. */
function log(label: string, ageDays: number, text = 'x\n'): string {
  const name = logFileName(label, new Date(Date.now() - ageDays * DAY))
  const f = path.join(dir, name)
  fs.writeFileSync(f, text)
  const t = new Date(Date.now() - ageDays * DAY)
  fs.utimesSync(f, t, t)
  return name
}

test('retention periods', () => {
  expect(retentionMs('day', 5)).toBe(DAY)
  expect(retentionMs('week', 5)).toBe(7 * DAY)
  expect(retentionMs('month', 5)).toBe(30 * DAY)
  expect(retentionMs('custom', 5)).toBe(5 * DAY)
  expect(retentionMs('never', 5)).toBeNull()
  expect(retentionMs('none', 5)).toBe(0)
})

test('lists only Fuyplex logs, newest first, with label and size', () => {
  const a = log('alice@web:22', 3)
  const b = log('pwsh.exe', 1, 'hello\n')
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'mine')
  fs.mkdirSync(path.join(dir, '2026-01-01_00-00-00_dir.log'))
  const l = listLogs(dir)
  expect(l.map((e) => e.name)).toEqual([b, a])
  expect(l[0]).toMatchObject({ label: 'pwsh.exe', size: 6 })
  expect(listLogs(path.join(dir, 'missing'))).toEqual([])
})

test('reads a log; the name must be a plain Fuyplex log name', () => {
  const n = log('box', 0, 'line 1\nline 2\n')
  expect(readLog(dir, n)).toEqual({ text: 'line 1\nline 2\n', truncated: false })
  for (const bad of ['..\\secret.log', '../x.log', 'notes.txt', 'C:\\Windows\\win.ini']) {
    expect(isLogName(bad)).toBe(false)
    expect(() => readLog(dir, bad)).toThrow('INVALID_ARGS')
  }
})

test('a very long log shows its end from a whole line', () => {
  const n = log('big', 0, 'a'.repeat(100) + '\n' + 'b\n'.repeat(MAX_READ / 2 + 10) + 'END\n')
  const r = readLog(dir, n)
  expect(r.truncated).toBe(true)
  expect(r.text.endsWith('END\n')).toBe(true)
  expect(r.text.startsWith('b\n')).toBe(true)
})

test('prune deletes only Fuyplex logs older than the period', () => {
  const old = log('old', 10)
  const recent = log('new', 2)
  fs.writeFileSync(path.join(dir, 'keep.txt'), 'x')
  fs.utimesSync(path.join(dir, 'keep.txt'), new Date(0), new Date(0))
  expect(pruneLogs(dir, 7 * DAY)).toBe(1)
  expect(fs.existsSync(path.join(dir, old))).toBe(false)
  expect(fs.existsSync(path.join(dir, recent))).toBe(true)
  expect(fs.existsSync(path.join(dir, 'keep.txt'))).toBe(true)
  expect(pruneLogs(dir, null)).toBe(0)
})

test('checksum: unchanged logs verify, edited ones do not; cast is valid asciinema', async () => {
  const { openSessionLog } = await import('../../src/main/sessions/sessionLog')
  const { verifyLog, readCast } = await import('../../src/main/sessions/logStore')
  const { parseCast } = await import('../../src/renderer/src/cast')
  const log = openSessionLog(dir, 'box', () => {}, { checksum: true, cast: { cols: 80, rows: 24 } })
  log.write('\x1b[32mhello\x1b[0m\r\n')
  log.resize?.(100, 30)
  log.write('bye\r\n')
  // While open: listed as open and never pruned, even with "delete everything".
  const [entry] = listLogs(dir)
  expect(entry).toMatchObject({ open: true, cast: true, checksum: false })
  expect(pruneLogs(dir, 0, Date.now() + DAY)).toBe(0)
  log.close()

  const [done] = listLogs(dir)
  expect(done).toMatchObject({ open: false, cast: true, checksum: true })
  expect(await verifyLog(dir, done.name)).toBe('ok')
  const cast = parseCast(readCast(dir, done.name))!
  expect(cast).toMatchObject({ width: 80, height: 24 })
  expect(cast.events.map((e) => e[1])).toEqual(['o', 'r', 'o'])
  expect(cast.events[0][2]).toBe('\x1b[32mhello\x1b[0m\r\n')

  fs.appendFileSync(path.join(dir, done.name), 'forged line\n')
  expect(await verifyLog(dir, done.name)).toBe('modified')
  fs.rmSync(path.join(dir, done.name + '.sha256'))
  expect(await verifyLog(dir, done.name)).toBe('missing')

  // Pruning removes the log with its recording.
  expect(pruneLogs(dir, 0, Date.now() + DAY)).toBe(1)
  expect(fs.readdirSync(dir)).toEqual([])
})

test('asciinema parser shortens long pauses and skips input and junk', async () => {
  const { parseCast } = await import('../../src/renderer/src/cast')
  const text = [
    '{"version":2,"width":10,"height":5}',
    '[0.5,"o","a"]',
    '[0.6,"i","secret"]',
    'garbage',
    '[30.5,"o","b"]'
  ].join('\n')
  const c = parseCast(text, 2)!
  expect(c.events).toEqual([
    [0.5, 'o', 'a'],
    [2.5, 'o', 'b']
  ])
  expect(c.duration).toBe(2.5)
  expect(parseCast('{"version":1}')).toBeNull()
  expect(parseCast('')).toBeNull()
})
