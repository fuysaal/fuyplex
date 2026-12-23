import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { pollVisible } from '../../src/renderer/src/pollVisible'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

function fakeDoc(): {
  doc: Parameters<typeof pollVisible>[2]
  show(v: boolean): void
  count(): number
} {
  const target = new EventTarget()
  let state: DocumentVisibilityState = 'visible'
  let listeners = 0
  const doc = {
    get visibilityState() {
      return state
    },
    addEventListener: (t: string, f: EventListener) => (listeners++, target.addEventListener(t, f)),
    removeEventListener: (t: string, f: EventListener) => (
      listeners--,
      target.removeEventListener(t, f)
    )
  } as unknown as Parameters<typeof pollVisible>[2]
  return {
    doc,
    show: (v) => {
      state = v ? 'visible' : 'hidden'
      target.dispatchEvent(new Event('visibilitychange'))
    },
    count: () => listeners
  }
}

test('a hidden window asks nothing and catches up at once when shown', () => {
  const d = fakeDoc()
  const fn = vi.fn()
  const stop = pollVisible(fn, 1000, d.doc)
  expect(fn).toHaveBeenCalledTimes(1)
  vi.advanceTimersByTime(2000)
  expect(fn).toHaveBeenCalledTimes(3)
  d.show(false)
  vi.advanceTimersByTime(60_000)
  expect(fn).toHaveBeenCalledTimes(3)
  d.show(true)
  expect(fn).toHaveBeenCalledTimes(4)
  vi.advanceTimersByTime(1000)
  expect(fn).toHaveBeenCalledTimes(5)
  stop()
  vi.advanceTimersByTime(5000)
  expect(fn).toHaveBeenCalledTimes(5)
  expect(d.count()).toBe(0)
})
