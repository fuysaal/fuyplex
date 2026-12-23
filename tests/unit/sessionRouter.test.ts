import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

declare global {
  interface Window {
    fuyplex: import('../../src/shared/ipc').FuyplexApi
  }
}

type DataCb = (id: string, d: string) => void
type ExitCb = (id: string, c: number | null) => void

let emitData: DataCb
let reported: [string, number][]
let emitExit: ExitCb
let mod: typeof import('../../src/renderer/src/sessionRouter')

beforeEach(async () => {
  vi.useFakeTimers()
  vi.resetModules()
  reported = []
  ;(globalThis as unknown as { window: unknown }).window = {
    fuyplex: {
      sessionShown: (id: string, n: number) => reported.push([id, n]),
      onData: (cb: DataCb) => {
        emitData = cb
        return () => {}
      },
      onExit: (cb: ExitCb) => {
        emitExit = cb
        return () => {}
      }
    }
  }
  mod = await import('../../src/renderer/src/sessionRouter')
})

afterEach(() => {
  vi.useRealTimers()
  delete (globalThis as unknown as { window?: unknown }).window
})

const handlers = (): {
  log: string[]
  h: import('../../src/renderer/src/sessionRouter').SessionHandlers
} => {
  const log: string[] = []
  return {
    log,
    h: {
      data: (d: string) => log.push(`d:${d}`),
      exit: (c: number | null) => log.push(`x:${c}`)
    }
  }
}

describe('sessionRouter', () => {
  it('delivers events to a registered session', () => {
    const { log, h } = handlers()
    mod.registerSession('a', h)
    emitData('a', 'hi')
    emitData('b', 'other')
    expect(log).toEqual(['d:hi'])
  })

  it('buffers events before register and flushes them in order, including exit', () => {
    emitData = () => {}
    const { log, h } = handlers()
    mod.registerSession('zz', handlers().h) // subscribes
    emitData('a', '1')
    emitData('a', '2')
    emitExit('a', 3)
    mod.registerSession('a', h)
    expect(log).toEqual(['d:1', 'd:2', 'x:3'])
  })

  it('drops buffers older than 5 s', () => {
    mod.registerSession('zz', handlers().h)
    emitData('a', '1')
    vi.advanceTimersByTime(5100)
    emitData('b', 'x') // triggers prune
    const { log, h } = handlers()
    mod.registerSession('a', h)
    expect(log).toEqual([])
  })

  it('drops a stale buffer at register time', () => {
    mod.registerSession('zz', handlers().h)
    emitData('a', '1')
    vi.advanceTimersByTime(5100)
    const { log, h } = handlers()
    mod.registerSession('a', h)
    expect(log).toEqual([])
  })

  it('delivers a late exit within 5 s of the previous event', () => {
    mod.registerSession('zz', handlers().h)
    emitData('a', '1')
    vi.advanceTimersByTime(4000)
    emitData('a', '2')
    vi.advanceTimersByTime(4000)
    emitExit('a', 0)
    const { log, h } = handlers()
    mod.registerSession('a', h)
    expect(log).toEqual(['d:1', 'd:2', 'x:0'])
  })

  it('unregister only removes its own handler', () => {
    const first = handlers()
    const second = handlers()
    const off1 = mod.registerSession('a', first.h)
    mod.registerSession('a', second.h)
    off1()
    emitData('a', 'x')
    expect(second.log).toEqual(['d:x'])
    expect(first.log).toEqual([])
  })

  it('reports output once it is on screen, in parts', () => {
    const waiting: (() => void)[] = []
    mod.registerSession('a', { data: (_d, shown) => waiting.push(shown), exit: () => {} })
    emitData('a', 'x'.repeat(40 * 1024))
    emitData('a', 'x'.repeat(40 * 1024))
    expect(reported).toEqual([])
    waiting[0]()
    expect(reported).toEqual([])
    waiting[1]()
    expect(reported).toEqual([['a', 80 * 1024]])
  })

  it('reports output it drops, so its session does not wait for ever', () => {
    mod.registerSession('zz', handlers().h)
    emitData('a', 'x'.repeat(70 * 1024))
    vi.advanceTimersByTime(5100)
    emitData('b', 'y'.repeat(70 * 1024))
    expect(reported).toEqual([['a', 70 * 1024]])
    vi.advanceTimersByTime(5100)
    mod.registerSession('b', handlers().h)
    expect(reported).toEqual([
      ['a', 70 * 1024],
      ['b', 70 * 1024]
    ])
  })
})
