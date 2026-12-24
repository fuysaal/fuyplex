// @vitest-environment jsdom
import { beforeAll, expect, test, vi } from 'vitest'
import { Terminal } from '@xterm/xterm'
import { resizeKeepingHistory } from '../../src/renderer/src/conptyFit'

beforeAll(() => {
  vi.stubGlobal('matchMedia', () => ({ addEventListener: vi.fn(), removeEventListener: vi.fn() }))
})

const make = (backend?: 'conpty'): Terminal =>
  new Terminal({
    cols: 20,
    rows: 6,
    allowProposedApi: true,
    windowsPty: backend ? { backend, buildNumber: 26100 } : undefined
  })
const write = (t: Terminal, s: string): Promise<void> => new Promise((r) => t.write(s, r))
const line = (t: Terminal, y: number): string =>
  t.buffer.active.getLine(y)?.translateToString(true) ?? ''
const state = (t: Terminal): { top: string; at: string; history: number } => {
  const b = t.buffer.active
  return { top: line(t, b.baseY), at: line(t, b.baseY + b.cursorY), history: b.baseY }
}
/** Ten lines of 15 characters and a prompt. */
const fill = (t: Terminal): Promise<void> =>
  write(t, Array.from({ length: 10 }, (_, i) => `${i}`.repeat(15) + '\r\n').join('') + '>')

test('wider: the first line that starts on the screen stays the first, all lines stay once', async () => {
  const t = make('conpty')
  await fill(t)
  resizeKeepingHistory(t, () => t.resize(10, 6))
  await write(t, '')
  // The top row is the end of line 7; the console host does not know its start.
  expect(state(t).top).toBe('7'.repeat(5))
  resizeKeepingHistory(t, () => t.resize(20, 6))
  await write(t, '')
  expect(state(t).top).toBe('8'.repeat(15))
  expect(state(t).at).toBe('>')
  const all = Array.from({ length: t.buffer.active.length }, (_, y) => line(t, y)).filter(Boolean)
  expect(all).toEqual([...Array.from({ length: 10 }, (_, i) => `${i}`.repeat(15)), '>'])
})

test('narrower: empty rows below the prompt are used before lines leave the screen', async () => {
  const t = make('conpty')
  await fill(t)
  await write(t, '\x1b[H\x1b[J' + 'a'.repeat(15) + '\r\n>')
  const before = state(t)
  resizeKeepingHistory(t, () => t.resize(10, 6))
  await write(t, '')
  expect(state(t).top).toBe('a'.repeat(10))
  expect(state(t).at).toBe('>')
  expect(before.top).toBe('a'.repeat(15))
})

test('other terminals and full-screen programs are resized as they are', async () => {
  const t = make()
  const reference = make()
  await fill(t)
  await fill(reference)
  resizeKeepingHistory(t, () => t.resize(10, 6))
  reference.resize(10, 6)
  expect(state(t)).toEqual(state(reference))
  const full = make('conpty')
  await write(full, '\x1b[?1049hfull')
  resizeKeepingHistory(full, () => full.resize(10, 4))
  expect(state(full).top).toBe('full')
})

test('wider while output is still waiting: it goes on where the cursor is', async () => {
  const t = make('conpty')
  await fill(t)
  resizeKeepingHistory(t, () => t.resize(10, 6))
  await write(t, '')
  t.write('one')
  resizeKeepingHistory(t, () => t.resize(20, 6))
  await write(t, 'two')
  expect(state(t).at).toBe('>onetwo')
  expect(state(t).top).toBe('8'.repeat(15))
})
