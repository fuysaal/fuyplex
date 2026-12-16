import { useEffect, useRef } from 'react'
import { ACTIONS } from '../../shared/actions'
import { canonicalizeChord, normalizeChord } from './keys/keybindings'
import { isModalOpen, isRecording } from './modal'
import type { Host } from '../../shared/types'
import type { Action } from './keys/keybindings'

/** Why `hotkey` cannot be used, or null when it is free. */
export function hotkeyClash(
  hotkey: string | null,
  bindings: Record<string, Action>,
  hosts: Host[],
  selfId: string | undefined
): string | null {
  if (hotkey === null) return null
  if (Object.hasOwn(bindings, hotkey)) {
    const a = ACTIONS.find((x) => x.id === bindings[hotkey])
    return `Already used by "${a?.label ?? bindings[hotkey]}" (change it in Settings > Shortcuts)`
  }
  const other = hosts.find((h) => h.hotkey === hotkey && h.id !== selfId)
  return other ? `Already used by host "${other.name}"` : null
}

/** The host whose shortcut is `chord`, if any. */
export const hostForChord = (hosts: readonly Host[], chord: string): Host | undefined =>
  hosts.find((h) => h.hotkey === chord)

const MODIFIERS = new Set(['control', 'shift', 'alt', 'meta'])

/**
 * Opens a host when its shortcut is pressed anywhere in the window (terminals
 * included). App shortcuts win over a host shortcut with the same chord.
 */
export function useHostHotkeys(
  hosts: readonly Host[],
  bindings: Record<string, Action>,
  open: (h: Host) => void
): void {
  const latest = useRef({ hosts, bindings, open })
  useEffect(() => {
    latest.current = { hosts, bindings, open }
  })
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (isRecording() || isModalOpen() || e.repeat) return
      if (MODIFIERS.has(e.key.toLowerCase())) return
      if (
        (e.target as Element | null)?.closest?.(
          '.search-bar, .tab-rename, .sftp-pane input, .logs-pane input'
        )
      )
        return
      const cur = latest.current
      const chord = canonicalizeChord(normalizeChord(e))
      if (Object.hasOwn(cur.bindings, chord)) return
      const h = hostForChord(cur.hosts, chord)
      if (!h) return
      e.preventDefault()
      e.stopPropagation()
      cur.open(h)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])
}
