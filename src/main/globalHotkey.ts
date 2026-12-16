import { globalShortcut, type BrowserWindow } from 'electron'
import type { Settings } from '../shared/types'

const MODS: Record<string, string> = { ctrl: 'Control', alt: 'Alt', shift: 'Shift', meta: 'Super' }
/** macOS: the renderer records ⌘ as "ctrl" (see normalizeChord), so both mean Command. */
const MAC_MODS: Record<string, string> = {
  ctrl: 'Command',
  alt: 'Alt',
  shift: 'Shift',
  meta: 'Command'
}
const NAMED: Record<string, string> = {
  arrowleft: 'Left',
  arrowright: 'Right',
  arrowup: 'Up',
  arrowdown: 'Down',
  space: 'Space',
  enter: 'Return',
  tab: 'Tab',
  escape: 'Escape',
  backspace: 'Backspace',
  delete: 'Delete',
  insert: 'Insert',
  home: 'Home',
  end: 'End',
  pageup: 'PageUp',
  pagedown: 'PageDown',
  '+': 'Plus'
}

/** Fuyplex chord ("ctrl+alt+t") → Electron accelerator ("Control+Alt+T"); null if unusable. */
export function toAccelerator(chord: string, platform = process.platform): string | null {
  const table = platform === 'darwin' ? MAC_MODS : MODS
  const plus = chord.endsWith('++')
  const parts = (plus ? chord.slice(0, -2) : chord).split('+').filter(Boolean)
  const key = plus ? '+' : parts.pop()
  if (!key) return null
  const mods = [...new Set(parts.map((m) => table[m]))]
  if (mods.some((m) => !m) || !mods.some((m) => m !== 'Shift')) return null
  let k: string | undefined
  if (/^[a-z0-9]$/.test(key)) k = key.toUpperCase()
  else if (/^f([1-9]|1\d|2[0-4])$/.test(key)) k = key.toUpperCase()
  else if (NAMED[key]) k = NAMED[key]
  else if (/^[`\-=[\];',./\\]$/.test(key)) k = key
  return k ? [...mods, k].join('+') : null
}

let current: string | null = null
let status: 'off' | 'ok' | 'taken' | 'invalid' = 'off'

export const globalHotkeyStatus = (): typeof status => status

/** Shows Fuyplex (restored and focused), or hides it when it is already in front. */
function toggle(win: BrowserWindow): void {
  if (win.isVisible() && win.isFocused() && !win.isMinimized()) {
    win.minimize()
    return
  }
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

/** (Re)registers the system-wide shortcut from the settings. */
export function applyGlobalHotkey(s: Settings, win: () => BrowserWindow | null): void {
  if (current) globalShortcut.unregister(current)
  current = null
  if (!s.globalHotkeyEnabled) {
    status = 'off'
    return
  }
  const acc = toAccelerator(s.globalHotkey)
  if (!acc) {
    status = 'invalid'
    return
  }
  let ok: boolean
  try {
    ok = globalShortcut.register(acc, () => {
      const w = win()
      if (w) toggle(w)
    })
  } catch {
    ok = false
  }
  current = ok ? acc : null
  status = ok ? 'ok' : 'taken'
}
