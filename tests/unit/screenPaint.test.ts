import type { Terminal } from '@xterm/xterm'
import { attachScreenPaint } from '../../src/renderer/src/screenPaint'

/** A terminal with 1000 lines of history, 10 rows on screen, and counted decorations. */
function fake(): {
  t: Terminal
  buf: { type: string; viewportY: number }
  rows(): number[]
  made(): number
  render(): void
} {
  const buf = {
    type: 'normal',
    length: 1010,
    baseY: 1000,
    cursorY: 9,
    viewportY: 1000,
    getLine: (y: number) => ({ y })
  }
  const live = new Set<{ line: number }>()
  let made = 0
  let onRender = (): void => {}
  const t = {
    rows: 10,
    buffer: { active: buf },
    onWriteParsed: () => ({ dispose: () => {} }),
    onRender: (cb: () => void) => ((onRender = cb), { dispose: () => {} }),
    registerMarker: (o: number) => {
      const m = { line: buf.baseY + buf.cursorY + o, isDisposed: false, dispose: () => {} }
      m.dispose = () => (m.isDisposed = true)
      return m
    },
    registerDecoration: ({ marker }: { marker: { line: number } }) => {
      made++
      live.add(marker)
      return { dispose: () => live.delete(marker) }
    }
  }
  return {
    t: t as unknown as Terminal,
    buf,
    rows: () => [...live].map((m) => m.line).sort((a, b) => a - b),
    made: () => made,
    render: () => onRender()
  }
}

let frames: Array<() => void> = []
const frame = (): void => frames.splice(0).forEach((f) => f())
beforeEach(() => {
  frames = []
  vi.stubGlobal('requestAnimationFrame', (f: () => void) => frames.push(f))
})
afterEach(() => vi.unstubAllGlobals())

const red = (): { x: number; width: number; color: string }[] => [{ x: 0, width: 1, color: '#f00' }]

test('only the screen and half a screen around it are coloured, once', () => {
  const f = fake()
  const p = attachScreenPaint(f.t, red, () => true)
  f.render()
  f.render()
  expect(frames).toHaveLength(1)
  frame()
  expect([f.rows()[0], f.rows().at(-1), f.rows().length]).toEqual([995, 1009, 15])
  f.render()
  frame()
  expect(f.made()).toBe(15) // nothing changed: nothing made again

  f.buf.viewportY = 100
  f.render()
  frame()
  expect([f.rows()[0], f.rows().at(-1)]).toEqual([95, 114])
  p.dispose()
  expect(f.rows()).toEqual([])
})

test('a full-screen program keeps the colours below it; switched off removes them', () => {
  const f = fake()
  let on = true
  attachScreenPaint(f.t, red, () => on)
  f.render()
  frame()
  f.buf.type = 'alternate'
  f.render()
  frame()
  expect(f.rows()).toHaveLength(15)
  f.buf.type = 'normal'
  on = false
  f.render()
  frame()
  expect(f.rows()).toEqual([])
})
