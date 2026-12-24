import { defaultBindings, type Action } from '../../../shared/actions'

export type { Action } from '../../../shared/actions'
export { canonicalizeChord, mergeBindings } from '../../../shared/actions'

export interface KeyEventLike {
  key: string
  ctrlKey: boolean
  shiftKey: boolean
  altKey: boolean
  metaKey: boolean
}

export const DEFAULT_KEYBINDINGS: Record<string, Action> = defaultBindings()

const MODIFIER_KEYS = new Set(['control', 'shift', 'alt', 'meta'])

/** The renderer runs on macOS (from the preload; false in unit tests without it). */
export function isMacUi(): boolean {
  return (
    (globalThis as { window?: { fuyplex?: { platform?: string } } }).window?.fuyplex?.platform ===
    'darwin'
  )
}

/** Ctrl is held for a click or Enter; on macOS also ⌘, as Ctrl+click is a right click there. */
export function ctrlHeld(e: { ctrlKey: boolean; metaKey: boolean }, mac = isMacUi()): boolean {
  return e.ctrlKey || (mac && e.metaKey)
}

/**
 * Canonical chord of a key event. On macOS ⌘ plays the part of Ctrl (⌘C copies, ⌘T opens a
 * tab, ⌘K the palette) and the real Control key is left to the terminal program (⌃C, ⌃R, ⌃K
 * in bash): it yields a "control+" chord that no shortcut uses.
 */
export function normalizeChord(e: KeyEventLike, mac = isMacUi()): string {
  const key = e.key === ' ' ? 'space' : e.key.toLowerCase()
  const parts: string[] = []
  if (mac) {
    if (e.metaKey) parts.push('ctrl')
    if (e.altKey) parts.push('alt')
    if (e.shiftKey) parts.push('shift')
    if (e.ctrlKey) parts.push('control')
    parts.push(key)
    return parts.join('+')
  }
  if (e.ctrlKey) parts.push('ctrl')
  if (e.altKey) parts.push('alt')
  if (e.shiftKey) parts.push('shift')
  if (e.metaKey) parts.push('meta')
  parts.push(key)
  return parts.join('+')
}

export function matchAction(bindings: Record<string, Action>, e: KeyEventLike): Action | null {
  if (MODIFIER_KEYS.has(e.key.toLowerCase())) return null
  const chord = normalizeChord(e)
  return Object.prototype.hasOwnProperty.call(bindings, chord) ? bindings[chord] : null
}
