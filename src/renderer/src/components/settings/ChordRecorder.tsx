import { useEffect, useRef, useState } from 'react'
import { isCanonicalChord } from '../../../../shared/actions'
import { modifierHint } from '../../keys/chordLabel'
import { canonicalizeChord, normalizeChord } from '../../keys/keybindings'
import { setRecording } from '../../modal'

interface Props {
  /** True when re-recording an existing chord: Backspace then removes it. */
  canRemove: boolean
  onChord(chord: string): void
  onCancel(): void
  onRemove(): void
}

const BARE_MODIFIERS = new Set(['control', 'shift', 'alt', 'meta', 'altgraph', 'os'])
const NOT_A_KEY = new Set(['dead', 'process', 'unidentified'])

/**
 * Captures the next key combination. Listens on window in the capture phase and swallows the
 * event completely, so no app action and no terminal ever sees the keys being recorded.
 */
export default function ChordRecorder(props: Props): React.JSX.Element {
  const latest = useRef(props)
  const [hint, setHint] = useState(false)
  useEffect(() => {
    latest.current = props
  })

  useEffect(() => {
    setRecording(true)
    const onKey = (e: KeyboardEvent): void => {
      e.preventDefault()
      e.stopImmediatePropagation()
      if (e.repeat) return
      const k = e.key.toLowerCase()
      if (BARE_MODIFIERS.has(k) || NOT_A_KEY.has(k)) return
      const bare = !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey
      const cb = latest.current
      if (bare && e.key === 'Escape') return cb.onCancel()
      if (bare && e.key === 'Backspace') return cb.canRemove ? cb.onRemove() : cb.onCancel()
      const chord = canonicalizeChord(normalizeChord(e))
      if (!isCanonicalChord(chord)) return
      // A bare printable key (or Enter/Tab) would be swallowed in every terminal.
      const fKey = /^f([1-9]|1\d|2[0-4])$/.test(k)
      const navShift = e.shiftKey && e.key.length > 1 && e.key !== 'Enter' && e.key !== 'Tab'
      if (!(e.ctrlKey || e.altKey || e.metaKey || fKey || navShift)) return setHint(true)
      cb.onChord(chord)
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      setRecording(false)
    }
  }, [])

  return (
    <span className="recorder" role="status">
      {hint ? modifierHint() : 'Press a key combination'}
      <small>{props.canRemove ? ' (Esc cancels, Backspace removes)' : ' (Esc cancels)'}</small>
    </span>
  )
}
