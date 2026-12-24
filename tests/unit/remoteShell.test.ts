import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import {
  type Elevator,
  createElevator,
  LEFT_ROOT,
  parseShellState,
  shellCommand
} from '../../src/main/sessions/remoteShell'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

test('reads the folder and how the user became root', () => {
  expect(parseShellState('')).toBeNull()
  expect(parseShellState('T 10\nC /srv\nP 10 1 1000 bash\n')).toEqual({ cwd: '/srv', root: null })
  const sudo = 'T 10\nC /srv\nP 10 1 1000 bash\nP 20 10 0 sudo\nP 21 20 0 sudo\nP 22 21 0 bash\n'
  expect(parseShellState(sudo)?.root).toEqual({ how: 'sudo', pid: 22 })
  // su to another user is not root.
  const other = 'T 10\nC /srv\nP 10 1 1000 bash\nP 20 10 0 su\nP 21 20 1001 bash\n'
  expect(parseShellState(other)?.root).toBeNull()
  // A command run through sudo is not a root shell.
  const cmd = 'T 10\nC /srv\nP 10 1 1000 bash\nP 20 10 0 sudo\nP 21 20 0 apt\n'
  expect(parseShellState(cmd)?.root).toBeNull()
  // Nor is a script or a single command that runs in one.
  const run = 'T 10\nC /srv\nP 10 1 1000 bash\nP 20 10 0 sudo\nP 21 20 0 bash\nA 21 '
  expect(parseShellState(run + 'bash deploy.sh \n')?.root).toBeNull()
  expect(parseShellState(run + 'bash -c sleep 9 \n')?.root).toBeNull()
  for (const shell of ['-bash ', '/bin/bash ', 'bash -l ', 'bash --rcfile /x -i '])
    expect(parseShellState(run + shell + '\n')?.root).toEqual({ how: 'sudo', pid: 21 })
})

test('sudo asks in English but root keeps the character set of the user', () => {
  const cmd = shellCommand('m', { elevate: 'sudo' })
  expect(cmd).not.toContain('LC_ALL=C')
  expect(cmd).toContain('env LC_ALL= LC_CTYPE="${LC_ALL:-${LC_CTYPE:-$LANG}}" LC_MESSAGES=C sudo ')
})

test('an unsafe folder never reaches the command', () => {
  expect(shellCommand('m', { dir: "/a'; rm -rf /" })).toMatch(/ sh ''$/)
})

const make = (
  secret: string | null,
  then: string | null = null,
  how: 'su' | 'sudo' = 'su'
): { e: Elevator; sent: string[]; get: ReturnType<typeof vi.fn> } => {
  const sent: string[] = []
  const get = vi.fn(async () => secret)
  const e = createElevator({ how, secret: get, then, write: (d) => sent.push(d) })
  return { e, sent, get }
}

test('answers the first password question once', async () => {
  const { e, sent, get } = make('pw')
  e.output('\x1b[1mPassword: \x1b[0m')
  await vi.advanceTimersByTimeAsync(200)
  expect(sent).toEqual(['pw\r'])
  e.output('\r\nsu: Authentication failure\r\nPassword: ')
  await vi.advanceTimersByTimeAsync(200)
  expect(sent).toEqual(['pw\r'])
  expect(get).toHaveBeenCalledTimes(1)
})

test('a user who types, or a late question, is left alone', async () => {
  const a = make('pw')
  a.e.typed('x')
  a.e.output('Password: ')
  await vi.advanceTimersByTimeAsync(200)
  expect(a.sent).toEqual([])
  const b = make('pw')
  await vi.advanceTimersByTimeAsync(21_000)
  b.e.output('Password: ')
  await vi.advanceTimersByTimeAsync(200)
  expect(b.sent).toEqual([])
})

test('types the folder change at the prompt of root only', async () => {
  const { e, sent } = make(null, 'cd /x')
  e.output('alice@srv:~$ ')
  await vi.advanceTimersByTimeAsync(200)
  expect(sent).toEqual([])
  e.output('\r\nroot@srv:~# ')
  await vi.advanceTimersByTimeAsync(200)
  expect(sent).toEqual([' cd /x\r'])
})

test('the password goes only to the question of su or sudo', async () => {
  const a = make('pw')
  a.e.output('root@srv:~# ')
  await vi.advanceTimersByTimeAsync(200)
  a.e.output('\r\nPassword: ')
  await vi.advanceTimersByTimeAsync(200)
  expect(a.sent).toEqual([])
  const b = make('pw', null, 'sudo')
  b.e.output('Enter password: ')
  await vi.advanceTimersByTimeAsync(200)
  b.e.output('\r\nPassword: ')
  await vi.advanceTimersByTimeAsync(200)
  expect(b.sent).toEqual([])
  b.e.output('\r\n[sudo] password for me: ')
  await vi.advanceTimersByTimeAsync(200)
  expect(b.sent).toEqual(['pw\r'])
})

test('nothing is typed into the own shell after a failed su', async () => {
  const { e, sent } = make(null, 'cd /x')
  e.output('su: Authentication failure\r\n' + LEFT_ROOT.slice(0, 5))
  e.output(LEFT_ROOT.slice(5) + 'me@srv ~ % ')
  await vi.advanceTimersByTimeAsync(200)
  expect(sent).toEqual([])
  expect(shellCommand('m', { elevate: 'su' })).toContain('printf "\\033]7717;user\\007"')
})
