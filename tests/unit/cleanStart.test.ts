import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import {
  type CleanStart,
  type Curtain,
  createCurtain,
  findPrompt
} from '../../src/main/sessions/cleanStart'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

const CLEAR = '\x1b[0m\x1b[H\x1b[2J\x1b[3J'
const PROMPT = '\x1b[?2004h\x1b[01;32mme@srv\x1b[00m:~$ '

const make = (
  mode: CleanStart = 'clear',
  over: { root?: boolean; busy?: () => boolean } = {}
): { c: Curtain; shown: () => string; hidden: () => string; opened: boolean[] } => {
  let shown = ''
  let hidden = ''
  const opened: boolean[] = []
  const c = createCurtain({
    mode,
    root: () => over.root ?? false,
    busy: over.busy ?? (() => false),
    show: (t) => (shown += t),
    hidden: (t) => (hidden += t),
    opened: (p) => opened.push(p)
  })
  return { c, shown: () => shown, hidden: () => hidden, opened }
}

test('finds the prompt, also a themed and a two-line one', () => {
  expect(findPrompt('Welcome\r\n')).toBeNull()
  expect(findPrompt('Welcome\r\nPassword: ')).toBeNull()
  expect(findPrompt('Welcome\r\nme@srv:~$ ')).toEqual({ at: 9, sure: false })
  expect(findPrompt('Hi\r\n\x1b[?2004hanything ')).toEqual({ at: 4, sure: true })
  // The line editor is off again: a command runs.
  expect(findPrompt('Hi\r\n\x1b[?2004hx \x1b[?2004l\r\nworking')).toBeNull()
  expect(findPrompt('Hi\r\n┌──(me㉿kali)\r\n└─$ ')?.at).toBe(4)
})

test('shows only the prompt; the welcome text goes to the log', async () => {
  const a = make()
  a.c.output('Welcome to srv\r\nLast login: today\r\n')
  a.c.output(PROMPT)
  expect(a.shown()).toBe('')
  await vi.advanceTimersByTimeAsync(100)
  expect(a.shown()).toBe(CLEAR + PROMPT)
  expect(a.hidden()).toBe('Welcome to srv\r\nLast login: today\r\n')
  expect(a.opened).toEqual([true])
  a.c.output('later')
  expect(a.shown()).toBe(CLEAR + PROMPT + 'later')
})

test('a reconnect keeps what is on the screen', async () => {
  const a = make('keep')
  a.c.output('Welcome\r\n' + PROMPT)
  await vi.advanceTimersByTimeAsync(100)
  expect(a.shown()).toBe('\x1b[0m' + PROMPT)
})

test('a reconnect: the prompt takes the place of the last passing line, a warning does not', async () => {
  const a = make('keep')
  a.c.passing('host connecting\r\n')
  // The security check found nothing to warn about.
  a.c.note('')
  expect(a.shown()).toBe('host connecting')
  a.c.output('Welcome\r\n' + PROMPT)
  await vi.advanceTimersByTimeAsync(100)
  expect(a.shown()).toBe('host connecting\r\x1b[J\x1b[0m' + PROMPT)

  const b = make('keep')
  b.c.passing('host connecting\r\n')
  b.c.note('weak cipher\r\n')
  b.c.output(PROMPT)
  await vi.advanceTimersByTimeAsync(100)
  expect(b.shown()).toBe('host connecting\r\nweak cipher\r\n\x1b[0m' + PROMPT)

  const c = make('keep')
  c.c.passing('host connecting\r\n')
  c.c.release()
  expect(c.shown()).toBe('host connecting\r\n')
})

test('a question, a key, a full-screen program or silence shows everything', async () => {
  const q = make()
  q.c.output('Your password has expired.\r\nNew password: ')
  await vi.advanceTimersByTimeAsync(500)
  expect(q.shown()).toBe('Your password has expired.\r\nNew password: ')
  expect(q.opened).toEqual([false])

  const k = make()
  k.c.output('Welcome\r\n')
  k.c.typed('\x1b[?1;2c') // the terminal itself answers
  expect(k.shown()).toBe('')
  k.c.typed('x')
  expect(k.shown()).toBe('Welcome\r\n')

  const f = make()
  f.c.output('Hi\r\n\x1b[?1049hmenu')
  expect(f.shown()).toBe('Hi\r\n\x1b[?1049hmenu')

  const s = make()
  s.c.output('Loading profile\r\n')
  await vi.advanceTimersByTimeAsync(5100)
  expect(s.shown()).toBe('Loading profile\r\n')
})

test('questions to the terminal are passed on at once, and only once', async () => {
  const a = make()
  a.c.output('Hi\r\n\x1b[c\x1b]11;?\x07')
  expect(a.shown()).toBe('\x1b[c\x1b]11;?\x07')
  a.c.output(PROMPT)
  await vi.advanceTimersByTimeAsync(100)
  expect(a.shown()).toBe('\x1b[c\x1b]11;?\x07' + CLEAR + PROMPT)
})

test('warnings stay readable, lines about the way in do not', async () => {
  const a = make()
  a.c.passing('connecting\r\n')
  a.c.note('weak cipher\r\n')
  a.c.output('Welcome\r\n')
  a.c.passing('forward ok\r\n')
  a.c.note('forward failed\r\n')
  a.c.output(PROMPT)
  await vi.advanceTimersByTimeAsync(100)
  expect(a.shown()).toBe(
    'connecting\r\nweak cipher\r\n' + CLEAR + 'weak cipher\r\nforward failed\r\n' + PROMPT
  )
})

test('becoming root: question, answer and folder change are hidden', async () => {
  let busy = true
  const a = make('clear', { root: true, busy: () => busy })
  a.c.output('Password: ')
  a.c.wait()
  await vi.advanceTimersByTimeAsync(10_000) // the user confirms with a fingerprint
  expect(a.shown()).toBe('')
  a.c.handled(false)
  a.c.output('\r\nroot@srv:~# ')
  await vi.advanceTimersByTimeAsync(100)
  expect(a.shown()).toBe('')
  a.c.handled(true)
  busy = false
  a.c.output(' cd /x && clear\r\n\x1b[H\x1b[2J\x1b[3Jroot@srv:/x# ')
  await vi.advanceTimersByTimeAsync(100)
  expect(a.shown()).toBe(CLEAR + 'root@srv:/x# ')
})

test('a wrong password or a folder that is gone is never hidden', async () => {
  const a = make('clear', { root: true })
  a.c.output('Password: ')
  a.c.wait()
  a.c.handled(false)
  a.c.output('\r\nsu: Authentication failure\r\n')
  a.c.release()
  expect(a.shown()).toContain('su: Authentication failure')

  const b = make('clear', { root: true })
  b.c.output('root@srv:~# ')
  b.c.handled(true)
  b.c.output(' cd /x && clear\r\n-bash: cd: /x: No such file\r\nroot@srv:~# ')
  await vi.advanceTimersByTimeAsync(100)
  expect(b.shown()).toContain('No such file')
})

test('an error or warning of the login stays, without the welcome text', async () => {
  const a = make()
  a.c.output(
    'Welcome\r\nCould not chdir to home directory /home/me: No such file or directory\r\n' +
      'Warning: your password will expire in 3 days\r\n' +
      '\x1b[31m-bash: /etc/profile.d/x.sh: Permission denied\x1b[0m\r\n' +
      'Unauthorized access is denied. Errors are logged.\r\n' +
      PROMPT
  )
  await vi.advanceTimersByTimeAsync(100)
  expect(a.shown()).toBe(
    CLEAR +
      'Could not chdir to home directory /home/me: No such file or directory\r\n' +
      'Warning: your password will expire in 3 days\r\n' +
      '-bash: /etc/profile.d/x.sh: Permission denied\r\n' +
      PROMPT
  )
})
