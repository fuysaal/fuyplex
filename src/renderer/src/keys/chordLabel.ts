/** Split a canonical chord into its modifier names and key ("ctrl++" -> ['ctrl'], '+'). */
function splitChord(chord: string): { mods: string[]; key: string } {
  if (chord === '+') return { mods: [], key: '+' }
  const keyStart = chord.endsWith('+') ? chord.length - 1 : chord.lastIndexOf('+') + 1
  const key = chord.slice(keyStart)
  const mods = chord
    .slice(0, Math.max(keyStart - 1, 0))
    .split('+')
    .filter(Boolean)
  return { mods, key }
}

const platform = (): string | undefined =>
  (globalThis as { window?: { fuyplex?: { platform?: string } } }).window?.fuyplex?.platform

/** Key cap names; on macOS the shortcut modifier is ⌘ (see normalizeChord). */
function modLabels(p = platform()): Record<string, string> {
  if (p === 'darwin') return { ctrl: '⌘', alt: '⌥', shift: '⇧', meta: '⌘', control: '⌃' }
  return { ctrl: 'Ctrl', alt: 'Alt', shift: 'Shift', meta: p === 'linux' ? 'Super' : 'Win' }
}

const KEY_LABELS: Record<string, string> = {
  arrowleft: '←',
  arrowup: '↑',
  arrowright: '→',
  arrowdown: '↓',
  enter: 'Enter',
  tab: 'Tab',
  pageup: 'PgUp',
  pagedown: 'PgDn',
  home: 'Home',
  end: 'End',
  escape: 'Esc',
  space: 'Space',
  backspace: 'Backspace',
  delete: 'Del',
  insert: 'Ins'
}

/** Display parts of a canonical chord, one per key cap: "ctrl+shift+arrowright" -> Ctrl, Shift, →. */
export function chordParts(chord: string, p = platform()): string[] {
  const MOD_LABELS = modLabels(p)
  const { mods, key } = splitChord(chord)
  // Letters and F-keys are just upper-cased ("f2" -> "F2").
  const label = Object.hasOwn(KEY_LABELS, key) ? KEY_LABELS[key] : key.toUpperCase()
  return [...mods.map((m) => (Object.hasOwn(MOD_LABELS, m) ? MOD_LABELS[m] : m)), label]
}

/** What the shortcut recorder asks for when a key is pressed without a modifier. */
export function modifierHint(p = platform()): string {
  const m = modLabels(p)
  return p === 'darwin' ? `Add ${m.ctrl}, ${m.alt} or ${m.control}` : `Add Ctrl, Alt or ${m.meta}`
}

/** Single-string form for filtering and accessible names: "Ctrl+Shift+→". */
export const chordLabel = (chord: string): string => chordParts(chord).join('+')
