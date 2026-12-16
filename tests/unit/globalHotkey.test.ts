import { expect, test, vi } from 'vitest'

vi.mock('electron', () => ({ globalShortcut: { register: vi.fn(), unregister: vi.fn() } }))

test('chords become Electron accelerators; a modifier other than Shift is required', async () => {
  const { toAccelerator } = await import('../../src/main/globalHotkey')
  // Pin the platform so the expected Control/Super mapping is deterministic on
  // any CI OS. On macOS the default maps ctrl/meta to Command (next test).
  expect(toAccelerator('ctrl+alt+t', 'win32')).toBe('Control+Alt+T')
  expect(toAccelerator('alt+meta+t', 'win32')).toBe('Alt+Super+T')
  expect(toAccelerator('meta+`', 'win32')).toBe('Super+`')
  expect(toAccelerator('ctrl+shift+f12', 'win32')).toBe('Control+Shift+F12')
  expect(toAccelerator('alt+space', 'win32')).toBe('Alt+Space')
  expect(toAccelerator('ctrl++', 'win32')).toBe('Control+Plus')
  expect(toAccelerator('shift+a', 'win32')).toBeNull()
  expect(toAccelerator('t', 'win32')).toBeNull()
  expect(toAccelerator('ctrl+ğ', 'win32')).toBeNull()
})

test('toAccelerator on macOS: ctrl (⌘ in the recorder) and meta both become Command', async () => {
  const { toAccelerator } = await import('../../src/main/globalHotkey')
  {
    expect(toAccelerator('alt+meta+t', 'darwin')).toBe('Alt+Command+T')
    expect(toAccelerator('ctrl+shift+space', 'darwin')).toBe('Command+Shift+Space')
    expect(toAccelerator('ctrl+alt+t', 'win32')).toBe('Control+Alt+T')
  }
})

