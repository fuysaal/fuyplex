import { fill, parseMacro, plainOutput, runMacro, type MacroIO } from '../../src/shared/macro'

test('parses steps and reports the line of a mistake', () => {
  const p = parseMacro(
    '# login\nask: Host\nssh admin@{{Host}}\nwait 60: password:\nsend: x\nsleep: 0.5\n'
  )
  expect(p.ok && p.steps).toEqual([
    { kind: 'ask', label: 'Host' },
    { kind: 'line', text: 'ssh admin@{{Host}}' },
    { kind: 'wait', text: 'password:', seconds: 60 },
    { kind: 'send', text: 'x' },
    { kind: 'sleep', seconds: 0.5 }
  ])
  expect(parseMacro('echo {{X}}')).toMatchObject({ ok: false, line: 1 })
  expect(parseMacro('ls\nsleep: soon')).toMatchObject({ ok: false, line: 2 })
  expect(parseMacro('wait:')).toMatchObject({ ok: false })
  expect(parseMacro('# only a note')).toMatchObject({ ok: false })
  expect(fill('a {{ H }} b', { H: 'x' })).toBe('a x b')
  expect(plainOutput('\x1b[1;31mpass\x1b[0mword:\x1b]0;t\x07')).toBe('password:')
})

function fakeIO(
  script: Record<string, string>,
  answers: Array<string | null> = []
): MacroIO & {
  sent: string[]
} {
  const subs = new Set<(d: string) => void>()
  const sent: string[] = []
  let cancel = false
  return {
    sent,
    write: (d) => {
      sent.push(d)
      const reply = script[d]
      if (reply) setTimeout(() => subs.forEach((cb) => cb(reply)), 5)
    },
    onOutput: (cb) => {
      subs.add(cb)
      return () => subs.delete(cb)
    },
    ask: async () => {
      const a = answers.shift()
      if (a === undefined) cancel = true
      return a ?? null
    },
    sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 20))),
    cancelled: () => cancel
  }
}

test('runs steps in order, waiting for the output', async () => {
  const p = parseMacro('ask: Host\nssh {{Host}}\nwait: assword:\nsend: secret\nsleep: 0.1\nexit')
  if (!p.ok) throw new Error()
  const io = fakeIO({ 'ssh db1\r': '\x1b[0mPassword: ' }, ['db1'])
  expect(await runMacro(p.steps, io)).toBe('done')
  expect(io.sent).toEqual(['ssh db1\r', 'secret', 'exit\r'])
})

test('a wait that never matches times out; a cancelled ask stops', async () => {
  const p = parseMacro('ls\nwait 1: never')
  if (!p.ok) throw new Error()
  expect(await runMacro(p.steps, fakeIO({}))).toMatch(/did not appear within 1 s/)
  const q = parseMacro('ask: X\necho {{X}}')
  if (!q.ok) throw new Error()
  const io = fakeIO({}, [null])
  expect(await runMacro(q.steps, io)).toBe('cancelled')
  expect(io.sent).toEqual([])
})
