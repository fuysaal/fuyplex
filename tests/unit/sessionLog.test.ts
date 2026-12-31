import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  AnsiStripper,
  LineStamper,
  logFileName,
  openSessionLog,
  stripAnsi
} from '../../src/main/sessions/sessionLog'

test('colours, cursor moves and titles are removed; text stays', () => {
  expect(stripAnsi('\x1b[1;34msrc\x1b[0m  \x1b]0;title\x07README\x1b[K')).toBe('src  README')
  expect(stripAnsi('a\x1b]8;;http://x\x1b\\link\x1b]8;;\x1b\\b')).toBe('alinkb')
})

test('each line starts with a timestamp; CR LF becomes LF', () => {
  let t = new Date(2026, 10, 29, 9, 5, 7).getTime()
  const s = new LineStamper(() => t)
  expect(s.feed('ls\r\nfile1\r\nfi')).toBe('[09:05:07] ls\n[09:05:07] file1\n[09:05:07] fi')
  t += 1000
  expect(s.feed('le2\r\n')).toBe('le2\n')
  expect(s.feed('prompt> ')).toBe('[09:05:08] prompt> ')
})

test('blank lines get no timestamp and runs of them become one', () => {
  const s = new LineStamper(() => new Date(2026, 10, 29, 9, 5, 7).getTime())
  expect(s.feed('\r\n\r\n   \r\n')).toBe('')
  expect(s.feed('  dir\r\n\r\n\r\n  \r\nok\r\n')).toBe('[09:05:07]   dir\n\n[09:05:07] ok\n')
})

test("the console's move to a new row is a line break", () => {
  expect(stripAnsi('reserved.\x1b[4;1HC:\\> dir\x1b[5HDone\x1b[2E!')).toBe(
    'reserved.\nC:\\> dir\nDone\n!'
  )
  // Moves within a row are not.
  expect(stripAnsi('ab\x1b[3;9Hc\x1b[2Cd')).toBe('abcd')
})

test('file names are safe and sortable', () => {
  const d = new Date(2026, 10, 29, 9, 5, 7)
  expect(logFileName('root@10.0.0.5:22', d)).toBe('2026-11-29_09-05-07_root@10.0.0.5_22.log')
  expect(logFileName('C:\\Windows\\cmd.exe', d)).toBe('2026-11-29_09-05-07_C__Windows_cmd.exe.log')
})

test('a log file gets a header, the cleaned output and a footer', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-log-'))
  const log = openSessionLog(dir, 'root@box')
  log.write('\x1b[32mok\x1b[0m\r\n')
  log.close()
  const files = fs.readdirSync(dir)
  expect(files).toHaveLength(1)
  const text = fs.readFileSync(path.join(dir, files[0]), 'utf8')
  expect(text).toMatch(/^# Fuyplex session log: root@box, started /)
  expect(text).toMatch(/\] ok\n/)
  expect(text).toMatch(/# session ended /)
  fs.rmSync(dir, { recursive: true, force: true })
})

test('with redact on, secrets in the log are masked', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-log-'))
  const log = openSessionLog(dir, 'box', () => {}, { redact: true })
  log.write('export TOKEN=ghp_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\r\n')
  log.write('ls -la /var/log\r\n')
  log.close()
  const text = fs.readFileSync(path.join(dir, fs.readdirSync(dir)[0]), 'utf8')
  expect(text).not.toContain('ghp_aaaa')
  expect(text).toContain('[REDACTED GitHub token]')
  expect(text).toContain('ls -la /var/log')
  fs.rmSync(dir, { recursive: true, force: true })
})

test('masking spans writes and never leaves a raw replay beside the log', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-log-'))
  try {
    const log = openSessionLog(dir, 'box', () => {}, { redact: true, cast: { cols: 80, rows: 24 } })
    log.write('password=demo')
    log.write('value\r\nnormal\n' + 'x'.repeat(65537))
    log.write('hidden\npassword=last')
    log.close()
    expect(fs.readdirSync(dir)).toEqual([log.name])
    const text = fs.readFileSync(path.join(dir, log.name!), 'utf8')
    expect(text).toContain('normal')
    expect(text).not.toMatch(/demo|value|hidden|last/)
    expect(text.match(/REDACTED password/g)).toHaveLength(2)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('a replay keeps colours but never records split prompt markers', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-log-'))
  try {
    const log = openSessionLog(dir, 'box', () => {}, { cast: { cols: 80, rows: 24 } })
    log.write('\x1b[32mhi\x1b]13')
    log.write('3;P;fuyplex=' + 'a'.repeat(16))
    log.write('b'.repeat(16) + ';end\x07ok\x1b[0m\r\n')
    const cmd = '\x1b]133;P;fuyplex=' + 'a'.repeat(32) + ';echo\x1b\\'
    for (let i = 1; i < cmd.length; i++) {
      log.write(cmd.slice(0, i))
      log.write(cmd.slice(i) + 'done\r\n')
    }
    log.close()
    expect(fs.readFileSync(path.join(dir, log.name!), 'utf8')).not.toContain('aaaaaaaa')
    const cast = fs.readFileSync(path.join(dir, log.name!.replace(/\.log$/, '.cast')), 'utf8')
    expect(cast).not.toMatch(/133;P|aaaaaaaa|bbbbbbbb/)
    expect(cast).toContain('32mhi')
    expect(cast).toContain('ok')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('ncurses resets, keypad and cursor-save escapes are removed too', () => {
  expect(stripAnsi('a\x1b(Bb\x1b7c\x1b8d\x1b=e\x1b>f')).toBe('abcdef')
})

test('an escape cut between two chunks is still removed', () => {
  const s = new AnsiStripper()
  expect(s.feed('red\x1b[3')).toBe('red')
  expect(s.feed('1mtext\x1b')).toBe('text')
  expect(s.feed('[0m done')).toBe(' done')
})

test('same label in the same second gets a second file, not a lost log', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-log-'))
  const a = openSessionLog(dir, 'box')
  const b = openSessionLog(dir, 'box')
  a.close()
  b.close()
  expect(fs.readdirSync(dir)).toHaveLength(2)
  fs.rmSync(dir, { recursive: true, force: true })
})
