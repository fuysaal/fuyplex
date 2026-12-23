import { EventEmitter } from 'node:events'
import { describe, expect, it, vi, type Mock } from 'vitest'
import { cascade, SessionKeeper, Windows } from '../../src/main/windows'
import { SessionManager } from '../../src/main/sessions/manager'
import type { Session } from '../../src/main/sessions/types'
import { PromptBroker } from '../../src/main/prompts'
import { guardIpc } from '../../src/main/lock/ipc'
import { IPC } from '../../src/shared/ipc'

type FakeWindow = EventEmitter & { webContents: { id: number; send: Mock } }

function fakeWindow(id: number): FakeWindow {
  return Object.assign(new EventEmitter(), {
    webContents: { id, send: vi.fn() },
    isDestroyed: () => false
  })
}

function fakeIpc(): {
  ipcMain: Electron.IpcMain
  call(ch: string, id: number, p?: unknown): unknown
} {
  const handlers = new Map<string, (...a: unknown[]) => unknown>()
  const set = (ch: string, fn: (...a: unknown[]) => unknown): void => void handlers.set(ch, fn)
  return {
    ipcMain: { handle: set, on: set } as unknown as Electron.IpcMain,
    call: (ch: string, id: number, p?: unknown) => handlers.get(ch)!({ sender: { id } }, p)
  }
}

function two(): { windows: Windows; a: FakeWindow; b: FakeWindow } {
  const windows = new Windows()
  const a = fakeWindow(1)
  const b = fakeWindow(2)
  windows.add(a as never)
  windows.add(b as never)
  return { windows, a, b }
}

interface FakeSession {
  data: ((d: string) => void) | null
  close: Mock
}

function session(): FakeSession & Session {
  const s = {
    data: null as FakeSession['data'],
    write: vi.fn(),
    resize: vi.fn(),
    close: vi.fn(),
    onData: (cb: (d: string) => void): void => {
      s.data = cb
    },
    onExit: vi.fn()
  }
  return s
}

describe('cascade', () => {
  const area = { x: 0, y: 0, width: 1920, height: 1040 }
  it('steps away from the window it was opened over', () => {
    expect(cascade({ x: 100, y: 50, width: 1100, height: 700 }, area)).toEqual({
      x: 130,
      y: 80,
      width: 1100,
      height: 700
    })
  })
  it('stays on the screen', () => {
    expect(cascade({ x: 815, y: 335, width: 1100, height: 700 }, area)).toMatchObject({
      x: 0,
      y: 0
    })
    expect(cascade({ x: 0, y: 0, width: 3000, height: 2000 }, area)).toEqual(area)
  })
})

describe('Windows', () => {
  it('sends to the owner only, and to nobody once it is closed', () => {
    const { windows, a, b } = two()
    windows.send('x', 1, 1)
    expect(a.webContents.send).toHaveBeenCalledWith('x', 1)
    a.emit('closed')
    windows.send('x', 2, 1)
    expect(a.webContents.send).toHaveBeenCalledTimes(1)
    expect(b.webContents.send).not.toHaveBeenCalled()
  })

  it('knows the calling window across awaits, else the one used last', async () => {
    const { windows, a, b } = two()
    const { ipcMain, call } = fakeIpc()
    windows.bindIpc(ipcMain)
    ipcMain.handle('t', async () => {
      await new Promise((r) => setTimeout(r, 1))
      return windows.current()
    })
    expect(await call('t', 1)).toBe(1)
    expect(windows.current()).toBe(2)
    a.emit('focus')
    expect(windows.current()).toBe(1)
    a.emit('closed')
    expect(windows.last()).toBe(b)
    expect(windows.primary()).toBe(2)
  })

  it('tells the other windows about saved changes, not when locked', async () => {
    const { windows, a, b } = two()
    const { ipcMain, call } = fakeIpc()
    let locked = false
    windows.bindIpc(ipcMain)
    guardIpc(
      ipcMain,
      () => locked,
      () => {}
    )
    ipcMain.handle(IPC.hostsSave, () => 'ok')
    expect(await call(IPC.hostsSave, 1)).toBe('ok')
    expect(b.webContents.send).toHaveBeenCalledWith(IPC.configChanged, 'hosts')
    expect(a.webContents.send).not.toHaveBeenCalled()
    locked = true
    await expect(call(IPC.hostsSave, 1)).rejects.toThrow('LOCKED')
    expect(b.webContents.send).toHaveBeenCalledTimes(1)
  })
})

describe('sessions and prompts of two windows', () => {
  it('closing one window leaves the other alone', async () => {
    const { windows, a, b } = two()
    const emit = (ch: string, p: unknown, o?: number): void => windows.send(ch, p, o)
    const owner = (): number | undefined => windows.current()
    const manager = new SessionManager(emit, owner)
    const prompts = new PromptBroker(emit, owner)
    const [s1, s2] = [session(), session()]
    windows.run(1, () => manager.add(s1))
    windows.run(2, () => manager.add(s2))
    s1.data?.('hello')
    expect(a.webContents.send).toHaveBeenCalledWith(
      IPC.data,
      expect.objectContaining({ data: 'hello' })
    )
    expect(b.webContents.send).not.toHaveBeenCalled()
    const ask = { kind: 'password', host: 'h', username: 'u' } as never
    const p1 = windows.run(1, () => prompts.askSecret(ask))
    const p2 = windows.run(2, () => prompts.askSecret(ask))
    expect(manager.countOf(1)).toBe(1)

    manager.closeAll(1)
    prompts.cancelAll(1)
    expect(s1.close).toHaveBeenCalled()
    expect(s2.close).not.toHaveBeenCalled()
    expect(await p1).toBeNull()
    prompts.answer(p2.requestId!, 'auth', 'pw')
    expect(await p2).toBe('pw')
  })

  it('a question for a window that is gone goes to the one used last', async () => {
    const { windows, a, b } = two()
    const emit = (ch: string, p: unknown, o?: number): void => windows.send(ch, p, o)
    const prompts = new PromptBroker(emit, () => windows.asked())
    a.emit('closed')
    const p = windows.run(1, () => prompts.askSecret({ kind: 'password' } as never))
    expect(b.webContents.send).toHaveBeenCalledWith(IPC.promptAuth, expect.anything())
    prompts.cancelAll(2)
    expect(await p).toBeNull()
  })
})

describe('SessionKeeper', () => {
  it('writes the oldest window, then the next one when it closes', () => {
    let primary: number | null = 1
    const write = vi.fn()
    const k = new SessionKeeper(() => primary, write)
    k.save(1, 'A')
    k.save(2, 'B')
    expect(write.mock.calls).toEqual([['A']])
    primary = 2
    k.closed(1, true, false)
    expect(write).toHaveBeenLastCalledWith('B')
  })
  it('keeps the first window while quitting, and null always clears', () => {
    let primary: number | null = 1
    const write = vi.fn()
    const k = new SessionKeeper(() => primary, write)
    k.save(1, 'A')
    k.save(2, 'B')
    primary = 2
    k.closed(1, true, true)
    expect(write.mock.calls).toEqual([['A']])
    k.save(2, null)
    expect(write).toHaveBeenLastCalledWith(null)
  })
})

describe('a window behind on output', () => {
  it('runs at full speed, and saves power again once it has caught up', () => {
    vi.useFakeTimers()
    try {
      const { windows, a, b } = two()
      const throttle = vi.fn()
      Object.assign(a.webContents, { setBackgroundThrottling: throttle })
      Object.assign(b.webContents, { setBackgroundThrottling: vi.fn() })
      windows.hurry(1)
      vi.advanceTimersByTime(4000)
      windows.hurry(1)
      vi.advanceTimersByTime(4000)
      expect(throttle.mock.calls).toEqual([[false]])
      vi.advanceTimersByTime(1100)
      expect(throttle.mock.calls).toEqual([[false], [true]])
      expect(
        (b.webContents as unknown as { setBackgroundThrottling: Mock }).setBackgroundThrottling
      ).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })
})
