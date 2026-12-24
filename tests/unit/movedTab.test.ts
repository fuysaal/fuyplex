import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { Terminal } from '@xterm/xterm'
import {
  extraState,
  movedTerminals,
  type MovedTerminal
} from '../../src/renderer/src/layout/movedTab'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

const moved = (sessionId: string | null): MovedTerminal => ({ sessionId }) as MovedTerminal

test('a terminal waits for its pane, also when React mounts the pane twice', () => {
  const end = vi.fn()
  movedTerminals.add('a', moved('s1'))
  expect(movedTerminals.use('a')?.sessionId).toBe('s1')
  movedTerminals.dropped('a', end)
  expect(movedTerminals.use('a')?.sessionId).toBe('s1')
  vi.advanceTimersByTime(10_000)
  expect(end).not.toHaveBeenCalled()
  movedTerminals.connected('a')
  expect(movedTerminals.use('a')).toBeNull()
})

test('a session whose pane never comes back is ended once', () => {
  const end = vi.fn()
  movedTerminals.add('b', moved('s2'))
  movedTerminals.use('b')
  movedTerminals.dropped('b', end)
  vi.advanceTimersByTime(10_000)
  expect(end.mock.calls).toEqual([['s2']])
  expect(movedTerminals.use('b')).toBeNull()
})

const term = (core: object, originMode = false): Terminal =>
  ({
    rows: 24,
    cols: 80,
    modes: { originMode },
    buffer: { active: { cursorX: 4, cursorY: 9 } },
    _core: core
  }) as unknown as Terminal

test('scroll region, mouse reports and a hidden cursor are carried over', () => {
  const plain = { buffer: { scrollTop: 0, scrollBottom: 23 } }
  expect(extraState(term(plain))).toBe('')
  const region = { buffer: { scrollTop: 0, scrollBottom: 22 } }
  expect(extraState(term(region))).toBe('\x1b[1;23r\x1b[10;5H')
  expect(extraState(term(region, true))).toBe('')
  expect(
    extraState(
      term({
        ...plain,
        coreMouseService: { activeEncoding: 'SGR' },
        coreService: { isCursorHidden: true }
      })
    )
  ).toBe('\x1b[?1006h\x1b[?25l')
  // Without the private fields nothing is sent.
  expect(extraState({ rows: 24 } as Terminal)).toBe('')
})
