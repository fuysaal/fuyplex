import { expect, test, vi } from 'vitest'

vi.mock('electron', () => ({ globalShortcut: { register: vi.fn(), unregister: vi.fn() } }))

test('chords become Electron accelerators; a modifier other than Shift is required', async () => {
  const { toAccelerator } = await import('../../src/main/globalHotkey')
  expect(toAccelerator('ctrl+alt+t')).toBe('Control+Alt+T')
  expect(toAccelerator('alt+meta+t')).toBe('Alt+Super+T')
  expect(toAccelerator('meta+`')).toBe('Super+`')
  expect(toAccelerator('ctrl+shift+f12')).toBe('Control+Shift+F12')
  expect(toAccelerator('alt+space')).toBe('Alt+Space')
  expect(toAccelerator('ctrl++')).toBe('Control+Plus')
  expect(toAccelerator('shift+a')).toBeNull()
  expect(toAccelerator('t')).toBeNull()
  expect(toAccelerator('ctrl+ğ')).toBeNull()
})

test('toAccelerator on macOS: ctrl (⌘ in the recorder) and meta both become Command', async () => {
  const { toAccelerator } = await import('../../src/main/globalHotkey')
  {
    expect(toAccelerator('alt+meta+t', 'darwin')).toBe('Alt+Command+T')
    expect(toAccelerator('ctrl+shift+space', 'darwin')).toBe('Command+Shift+Space')
    expect(toAccelerator('ctrl+alt+t', 'win32')).toBe('Control+Alt+T')
  }
})
