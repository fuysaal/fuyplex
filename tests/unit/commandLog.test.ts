import { expect, test } from 'vitest'
import {
  commandFromLine,
  commandLog,
  formatDuration,
  looksLikePrompt,
  toCsv
} from '../../src/renderer/src/commandLog'

test('command text after the prompt', () => {
  expect(commandFromLine('PS C:\\Users\\me> Get-Process | select -First 3')).toBe(
    'Get-Process | select -First 3'
  )
  expect(commandFromLine('me@box:~/src$ make test')).toBe('make test')
  expect(commandFromLine('root@srv:/# ss -ltn')).toBe('ss -ltn')
  expect(commandFromLine('me@pc demo % ls -la')).toBe('ls -la')
  expect(commandFromLine('❯ git status')).toBe('git status')
  expect(commandFromLine('C:\\Users\\me>dir')).toBe('C:\\Users\\me>dir')
  // With the column where the prompt ended, redirections in the command stay intact.
  expect(commandFromLine('me@box:~$ echo a > b', 10)).toBe('echo a > b')
  expect(commandFromLine('C:\\Users\\me>dir /b', 12)).toBe('dir /b')
})

test('prompt lines', () => {
  expect(looksLikePrompt('ubuntu@srv:~$ ')).toBe(true)
  expect(looksLikePrompt('root@srv:/# ')).toBe(true)
  expect(looksLikePrompt('PS C:\\x> ')).toBe(true)
  expect(looksLikePrompt('Compiling foo...')).toBe(false)
})

test('start, finish, csv', () => {
  commandLog.clear()
  const id = commandLog.start({
    paneId: 'p',
    where: 'bash',
    command: 'echo "a,b"',
    cwd: '/tmp',
    start: 1_700_000_000_000
  })
  commandLog.finish(id, 1_700_000_001_500, 2)
  expect(commandLog.list()[0]).toMatchObject({ duration: 1500, exit: 2 })
  expect(toCsv(commandLog.list())).toContain('"echo ""a,b"""')
  expect(formatDuration(1500)).toBe('1.5 s')
  expect(formatDuration(null)).toBe('running')
})

test('a command that goes to another window leaves this timeline', () => {
  commandLog.clear()
  const e = { paneId: 'p', where: 'bash', command: 'sleep 9', cwd: null, start: 1 }
  const id = commandLog.start(e)
  commandLog.start({ ...e, command: 'ls' })
  commandLog.remove(id)
  expect(commandLog.list().map((x) => x.command)).toEqual(['ls'])
  commandLog.remove(id)
  expect(commandLog.list()).toHaveLength(1)
})
