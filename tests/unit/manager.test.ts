import { describe, expect, test, vi } from 'vitest'
import { SessionManager } from '../../src/main/sessions/manager'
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
})
