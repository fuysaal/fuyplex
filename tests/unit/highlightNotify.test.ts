// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest'
import type { Terminal } from '@xterm/xterm'
import type { HighlightRule } from '../../src/shared/features'

vi.mock('../../src/renderer/src/screenPaint', () => ({
  attachScreenPaint: () => ({ dispose: () => {}, refresh: () => {} })
}))
import { attachHighlighter } from '../../src/renderer/src/highlight'
import { DEFAULT_HIGHLIGHTS } from '../../src/shared/features'

afterEach(() => vi.unstubAllGlobals())

test('clearing the screen does not report old lines again', () => {
  vi.stubGlobal('requestAnimationFrame', (f: () => void) => f())
  const lines: string[] = []
  const buf = {
    type: 'normal',
    baseY: 0,
    cursorY: 0,
    getLine: (y: number) => ({ translateToString: () => lines[y] ?? '' })
  }
  const markers: Array<{ line: number; isDisposed: boolean; dispose: () => void }> = []
  let written = (): void => {}
  const t = {
    buffer: { active: buf, normal: buf },
    onWriteParsed: (f: () => void) => {
      written = f
      return { dispose: () => {} }
    },
    registerMarker: () => {
      let gone = (): void => {}
      const m = {
        line: buf.baseY + buf.cursorY,
        isDisposed: false,
        onDispose: (f: () => void) => void (gone = f),
        dispose: () => {
          if (m.isDisposed) return
          m.isDisposed = true
          gone()
        }
      }
      markers.push(m)
      return m
    }
  }
  const RULES: HighlightRule[] = [{ ...DEFAULT_HIGHLIGHTS[0], notify: true }]
  const seen: string[] = []
  attachHighlighter(
    t as unknown as Terminal,
    () => ({ enabled: true, rules: RULES }),
    (_r, line) => seen.push(line)
  )
  lines.push('error: one', '$ ')
  buf.cursorY = 1
  written()
  expect(seen).toEqual(['error: one'])
  // Ctrl+L: the screen moves into the history and its markers go.
  buf.baseY = 1
  buf.cursorY = 0
  markers.forEach((m) => m.dispose())
  written()
  expect(seen).toEqual(['error: one'])
  lines.push('error: two', '$ ')
  lines[1] = 'error: two'
  buf.cursorY = 1
  written()
  expect(seen).toEqual(['error: one', 'error: two'])
})

test('text from the last run or another window is not reported, later lines are', async () => {
  const frames: Array<() => void> = []
  vi.stubGlobal('requestAnimationFrame', (f: () => void) => frames.push(f))
  vi.stubGlobal('matchMedia', () => ({ addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  const frame = (): void => frames.splice(0).forEach((f) => f())
  const { Terminal: Real } = await import('@xterm/xterm')
  const rules: HighlightRule[] = [{ ...DEFAULT_HIGHLIGHTS[0], notify: true }]
  for (const [old, back] of [
    ['error: old\r\n$ ', ''],
    ['error: old\r\n$ \x1b[?1049hvim', '\x1b[?1049l']
  ]) {
    const t = new Real({ cols: 40, rows: 6, allowProposedApi: true })
    const seen: string[] = []
    const h = attachHighlighter(
      t,
      () => ({ enabled: true, rules }),
      (_r, line) => seen.push(line)
    )
    await new Promise<void>((r) =>
      t.write(old, () => {
        h.markRead()
        r()
      })
    )
    await new Promise<void>((r) => setTimeout(r))
    frame()
    await new Promise<void>((r) => t.write(back, r))
    await new Promise<void>((r) => setTimeout(r))
    frame()
    expect(seen).toEqual([])
    await new Promise<void>((r) => t.write('make\r\nerror: new\r\n$ ', r))
    await new Promise<void>((r) => setTimeout(r))
    frame()
    expect(seen).toEqual(['error: new'])
    h.dispose()
  }
})
