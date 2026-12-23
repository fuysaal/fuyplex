import { describe, expect, test, vi } from 'vitest'
import { PAUSE_ABOVE, RESUME_BELOW, SessionManager } from '../../src/main/sessions/manager'
import { resolveShell } from '../../src/main/sessions/pty'
import type { Session } from '../../src/main/sessions/types'

type FakeSession = Session & { emitData: (d: string) => void; emitExit: (c: number | null) => void }

function fakeSession(): FakeSession {
  let data: (d: string) => void = () => {}
  let exit: (c: number | null) => void = () => {}
  const s: FakeSession = {
    write: vi.fn(),
    resize: vi.fn(),
    close: vi.fn(),
    onData: (cb) => {
      data = cb
    },
    onExit: (cb) => {
      exit = cb
    },
    emitData: (d) => data(d),
    emitExit: (c) => exit(c)
  }
  return s
}

describe('SessionManager', () => {
  test('emits data with id', () => {
    const emit = vi.fn()
    const m = new SessionManager(emit)
    const s = fakeSession()
    const id = m.add(s)
    s.emitData('hi')
    expect(emit).toHaveBeenCalledWith('session:data', { id, data: 'hi' })
  })

  test('exit removes session and emits', () => {
    const emit = vi.fn()
    const m = new SessionManager(emit)
    const s = fakeSession()
    const id = m.add(s)
    s.emitExit(3)
    expect(emit).toHaveBeenCalledWith('session:exit', { id, code: 3 })
    m.write(id, 'x')
    expect(s.write).not.toHaveBeenCalled()
    expect(m.has(id)).toBe(false)
  })

  test('routes write/resize/close; ignores unknown id', () => {
    const m = new SessionManager(vi.fn())
    const s = fakeSession()
    const id = m.add(s)
    m.write(id, 'a')
    m.resize(id, 80, 24)
    m.close(id)
    expect(s.write).toHaveBeenCalledWith('a')
    expect(s.resize).toHaveBeenCalledWith(80, 24)
    expect(s.close).toHaveBeenCalled()
    expect(() => {
      m.write('nope', 'a')
      m.resize('nope', 1, 1)
      m.close('nope')
    }).not.toThrow()
  })

  test('closeAll closes all', () => {
    const m = new SessionManager(vi.fn())
    const a = fakeSession()
    const b = fakeSession()
    m.add(a)
    m.add(b)
    m.closeAll()
    expect(a.close).toHaveBeenCalled()
    expect(b.close).toHaveBeenCalled()
  })
})

// Windows shell lookup (Linux / macOS use unixShells).
describe.runIf(process.platform === 'win32')('resolveShell', () => {
  test('falls to powershell.exe', () => {
    expect(resolveShell(null, (e) => e === 'powershell.exe')).toBe('powershell.exe')
  })
  test('prefers pwsh', () => {
    expect(resolveShell(null, () => true)).toBe('pwsh.exe')
  })
  test('uses preferred when found', () => {
    expect(resolveShell('nu.exe', () => true)).toBe('nu.exe')
  })
  test('unfound preferred falls through', () => {
    expect(resolveShell('nu.exe', (e) => e === 'powershell.exe')).toBe('powershell.exe')
  })
})

describe('session limit', () => {
  test('full at 64 sessions', () => {
    const m = new SessionManager(vi.fn())
    for (let i = 0; i < 63; i++) m.add(fakeSession())
    expect(m.full).toBe(false)
    m.add(fakeSession())
    expect(m.full).toBe(true)
  })

  test('split: only for the window that owns the session, and only on the same host', () => {
    let owner = 1
    const m = new SessionManager(vi.fn(), () => owner)
    const second = fakeSession()
    const s = { ...fakeSession(), split: vi.fn(() => second) }
    const id = m.add(s, null, null, 'host-1')
    const size = { cols: 80, rows: 24 }
    expect(m.split(id, 'host-1', size, '/var/www')).toBe(second)
    expect(s.split).toHaveBeenCalledWith(size, '/var/www')
    expect(m.split(id, 'host-2', size)).toBeNull()
    expect(m.split('nope', 'host-1', size)).toBeNull()
    owner = 2
    expect(m.split(id, 'host-1', size)).toBeNull()
    expect(s.split).toHaveBeenCalledTimes(1)
    // A session that cannot share its connection.
    expect(m.split(m.add(fakeSession(), null, null, 'host-1'), 'host-1', size)).toBeNull()
  })
})

describe('moving sessions to another window', () => {
  const setup = (): {
    m: SessionManager
    s: FakeSession
    id: string
    emit: ReturnType<typeof vi.fn>
    as: (w: number) => void
  } => {
    let win = 1
    const emit = vi.fn()
    const m = new SessionManager(emit, () => win)
    const s = fakeSession()
    const id = m.add(s)
    return { m, s, id, emit, as: (w) => (win = w) }
  }

  test('output is held and follows in order to the new window, then flows on', () => {
    const { m, s, id, emit, as } = setup()
    expect(m.hold([id])).toBe(true)
    s.emitData('a')
    s.emitData('b')
    expect(emit).not.toHaveBeenCalled()
    m.handOver([id], 2)
    as(2)
    m.claim([id])
    s.emitData('c')
    expect(emit.mock.calls.map((c) => [(c[1] as { data: string }).data, c[2]])).toEqual([
      ['a', 2],
      ['b', 2],
      ['c', 2]
    ])
    expect([m.countOf(1), m.countOf(2)]).toEqual([0, 1])
  })

  test('a session that ends on the way still reports its exit to the new window', () => {
    const { m, s, id, emit, as } = setup()
    m.hold([id])
    m.handOver([id], 2)
    s.emitData('bye')
    s.emitExit(0)
    as(2)
    m.claim([id])
    expect(emit.mock.calls.map((c) => [c[0], c[2]])).toEqual([
      ['session:data', 2],
      ['session:exit', 2]
    ])
  })

  test('another window can neither hold, take nor claim it', () => {
    const { m, s, id, emit, as } = setup()
    as(3)
    expect(m.hold([id])).toBe(false)
    as(1)
    m.hold([id])
    s.emitData('x')
    as(3)
    m.handOver([id], 3)
    m.claim([id])
    expect(emit).not.toHaveBeenCalled()
    expect(m.countOf(1)).toBe(1)
  })

  test('holds all or nothing', () => {
    const { m, s, id, emit } = setup()
    expect(m.hold([id, 'gone'])).toBe(false)
    s.emitData('x')
    expect(emit).toHaveBeenCalledTimes(1)
  })

  test('an unclaimed session gets its output after a while', () => {
    vi.useFakeTimers()
    try {
      const { m, s, id, emit } = setup()
      m.hold([id])
      s.emitData('x')
      vi.advanceTimersByTime(30_000)
      expect(emit).toHaveBeenCalledWith('session:data', { id, data: 'x' }, 1)
    } finally {
      vi.useRealTimers()
    }
  })

  test('held output is bounded; the newest stays', () => {
    const { m, s, id, emit } = setup()
    m.hold([id])
    const mb = 'x'.repeat(1024 * 1024)
    for (let i = 0; i < 12; i++) s.emitData(i + mb)
    m.claim([id])
    expect(emit.mock.calls.length).toBeLessThanOrEqual(8)
    expect((emit.mock.calls.at(-1)![1] as { data: string }).data.startsWith('11')).toBe(true)
  })
})

describe('output faster than the screen', () => {
  const slow = (): FakeSession & { pause: () => void; resume: () => void } =>
    Object.assign(fakeSession(), { pause: vi.fn(), resume: vi.fn() })
  const setup = (): {
    m: SessionManager
    s: ReturnType<typeof slow>
    id: string
    behind: ReturnType<typeof vi.fn>
    from: (w: number) => void
  } => {
    let win = 1
    const behind = vi.fn()
    const m = new SessionManager(vi.fn(), () => win, behind)
    const s = slow()
    const id = m.add(s)
    return { m, s, id, behind, from: (w) => (win = w) }
  }

  test('pauses the source, and goes on once most of it is shown', () => {
    const { m, s, id, behind } = setup()
    s.emitData('x'.repeat(PAUSE_ABOVE))
    expect(s.pause).not.toHaveBeenCalled()
    s.emitData('xx')
    s.emitData('xx')
    expect(s.pause).toHaveBeenCalledTimes(1)
    expect(behind).toHaveBeenCalledExactlyOnceWith(1)
    m.shown(id, PAUSE_ABOVE - RESUME_BELOW)
    expect(s.resume).not.toHaveBeenCalled()
    m.shown(id, 100)
    expect(s.resume).toHaveBeenCalledTimes(1)
  })

  test('a report from another window, or a negative one, does not count', () => {
    const { m, s, id, from } = setup()
    s.emitData('x'.repeat(PAUSE_ABOVE + 1))
    from(2)
    m.shown(id, PAUSE_ABOVE)
    from(1)
    m.shown(id, -5)
    expect(s.resume).not.toHaveBeenCalled()
  })

  test('closing a paused session lets it go on first, so it can end', () => {
    const { m, s, id } = setup()
    s.emitData('x'.repeat(PAUSE_ABOVE + 1))
    m.close(id)
    expect(s.resume).toHaveBeenCalledTimes(1)
    expect(s.close).toHaveBeenCalledTimes(1)
  })

  test('a paused session goes on after its tab moved to another window', () => {
    const { m, s, id, from } = setup()
    s.emitData('x'.repeat(PAUSE_ABOVE + 1)) // window 1 never shows this
    expect(m.hold([id])).toBe(true)
    s.emitData('late')
    m.handOver([id], 2)
    from(2)
    m.claim([id])
    expect(s.resume).toHaveBeenCalledTimes(1)
  })

  test('sessions that cannot pause just go on', () => {
    const m = new SessionManager(vi.fn())
    const s = fakeSession()
    m.add(s)
    expect(() => s.emitData('x'.repeat(PAUSE_ABOVE + 1))).not.toThrow()
  })
})
