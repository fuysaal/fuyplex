import { useEffect, useRef, useState } from 'react'
import { ACTIONS, defaultBindings, type Action } from '../../../../shared/actions'
import { chordLabel, chordParts } from '../../keys/chordLabel'
import { bindChord, chordsOf, findConflict, unbindChord } from '../../keys/conflicts'
import { createSaveQueue, type Updater } from '../../keys/saveQueue'
import ChordRecorder from './ChordRecorder'

type Bindings = Record<string, Action>
type ActionDef = (typeof ACTIONS)[number]

interface Props {
  bindings: Bindings
  onBindingsSaved(b: Bindings): void
  /** Ask the window to confirm a reset of every shortcut. */
  onAskResetAll(): void
  /** The pane hands the window its imperative handlers (null on unmount). */
  register(h: PaneHandlers | null): void
}

export interface PaneHandlers {
  resetAll(): void
  /** Returns true when Esc was consumed (e.g. dismissed the conflict prompt). */
  escape(): boolean
}

interface Recording {
  action: Action
  /** Existing chord being re-recorded; null when adding. */
  chord: string | null
}

interface Conflict extends Recording {
  next: string
  other: Action
}

const GROUPS = ['Tabs', 'Panes', 'Terminal', 'Window', 'App'] as const
/** Keys that belong to a place, not to an action: shown for reference, not editable. */
const FIXED = [
  { label: 'New line without running the command', keys: ['Shift', 'Enter'] },
  { label: 'Open the link under the pointer', keys: ['Ctrl', 'Click'] },
  { label: 'Search box: open in the other place (tab or split)', keys: ['Ctrl', 'Enter'] }
]
const LABELS = new Map(ACTIONS.map((a) => [a.id, a.label]))
const DEFAULTS = defaultBindings()

/** Chords of an action in default order first, then user additions. */
function orderedChords(b: Bindings, def: ActionDef): string[] {
  const rank = (c: string): number => {
    const i = def.defaults.indexOf(c)
    return i === -1 ? def.defaults.length : i
  }
  return chordsOf(b, def.id).sort((x, y) => rank(x) - rank(y))
}

function isDefault(b: Bindings, def: ActionDef): boolean {
  return (
    chordsOf(b, def.id).length === def.defaults.length && def.defaults.every((c) => b[c] === def.id)
  )
}

export default function ShortcutsPane({
  bindings,
  onBindingsSaved,
  onAskResetAll,
  register
}: Props): React.JSX.Element {
  const [filter, setFilter] = useState('')
  const [rec, setRec] = useState<Recording | null>(null)
  const [conflict, setConflict] = useState<Conflict | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState<{ action: Action; text: string } | null>(null)
  const [view, setView] = useState(bindings)
  const [q0] = useState(() =>
    createSaveQueue({
      initial: bindings,
      save: (diff) => window.fuyplex.saveKeybindings(diff),
      onView: setView,
      // onBindingsSaved is App's stable setter, so capturing it once is safe.
      onIdle: onBindingsSaved,
      onError: () => setError('Could not save shortcuts')
    })
  )
  useEffect(() => q0.sync(bindings), [q0, bindings])

  const edit = (u: Updater): void => {
    setError(null)
    setNote(null)
    q0.apply(u)
  }

  const finish = (): void => {
    setRec(null)
    setConflict(null)
  }
  // The window routes Esc and Reset-all confirmation here.
  const conflictRef = useRef(conflict)
  useEffect(() => {
    conflictRef.current = conflict
  })
  useEffect(() => {
    register({
      resetAll: () => edit(() => ({ ...DEFAULTS })),
      escape: () => {
        if (!conflictRef.current) return false
        setConflict(null)
        return true
      }
    })
    return () => register(null)
    // edit only touches stable refs and setters
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [register])

  const record = (r: Recording, chord: string): void => {
    if (chord === r.chord) return finish()
    const other = findConflict(q0.view(), chord, r.action)
    if (other) {
      setRec(null)
      return setConflict({ ...r, next: chord, other })
    }
    edit((b) => bindChord(b, r.action, chord, { replacing: r.chord }))
    finish()
  }

  const resetAction = (def: ActionDef): void => {
    edit((b) => {
      let next = b
      for (const c of chordsOf(next, def.id)) next = unbindChord(next, c)
      // Defaults currently owned by another action stay with it: never steal silently.
      for (const c of def.defaults) {
        if (!Object.hasOwn(next, c)) next = { ...next, [c]: def.id }
      }
      return next
    })
    const held = def.defaults
      .filter((c) => view[c] !== undefined && view[c] !== def.id)
      .map((c) => `${chordLabel(c)} is used by ${LABELS.get(view[c])}, not restored`)
    if (held.length > 0) setNote({ action: def.id, text: held.join('; ') })
  }

  const q = filter.trim().toLowerCase()
  const matches = (def: ActionDef, chords: string[]): boolean =>
    q === '' ||
    def.label.toLowerCase().includes(q) ||
    chords.some((c) => chordLabel(c).toLowerCase().includes(q) || c.includes(q))

  const fixed = FIXED.filter(
    (f) =>
      q === '' || f.label.toLowerCase().includes(q) || f.keys.join('+').toLowerCase().includes(q)
  )

  return (
    <div className="shortcuts">
      <h2 className="pane-title">Shortcuts</h2>
      <div className="shortcuts-bar">
        <input
          className="field"
          type="search"
          placeholder="Filter by action or key"
          aria-label="Filter shortcuts"
          value={filter}
          spellCheck={false}
          onChange={(e) => setFilter(e.target.value)}
        />
        <button type="button" onClick={onAskResetAll}>
          Reset all to defaults
        </button>
      </div>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {GROUPS.map((group) => {
        const rows = ACTIONS.filter((a) => a.group === group)
          .map((def) => ({ def, chords: orderedChords(view, def) }))
          .filter(({ def, chords }) => matches(def, chords))
        if (rows.length === 0) return null
        return (
          <section key={group} className="shortcut-group">
            <h3>{group}</h3>
            {rows.map(({ def, chords }) => {
              const recHere = rec?.action === def.id ? rec : null
              const conflictHere = conflict?.action === def.id ? conflict : null
              return (
                <div key={def.id} className="shortcut-row" data-action={def.id}>
                  <span className="shortcut-label">{def.label}</span>
                  <span className="shortcut-chords">
                    {chords.map((c) => (
                      <span key={c} className="chip">
                        <button
                          type="button"
                          className="chip-key"
                          aria-label={`Change ${chordLabel(c)} for ${def.label}`}
                          onClick={() => {
                            setConflict(null)
                            setRec({ action: def.id, chord: c })
                          }}
                        >
                          {chordParts(c).map((p, i) => (
                            <kbd key={i}>{p}</kbd>
                          ))}
                        </button>
                        <button
                          type="button"
                          className="chip-remove"
                          aria-label={`Remove ${chordLabel(c)} from ${def.label}`}
                          onClick={() => edit((b) => unbindChord(b, c))}
                        >
                          ×
                        </button>
                      </span>
                    ))}
                    {recHere ? (
                      <ChordRecorder
                        canRemove={recHere.chord !== null}
                        onChord={(c) => record(recHere, c)}
                        onCancel={finish}
                        onRemove={() => {
                          const old = recHere.chord
                          if (old) edit((b) => unbindChord(b, old))
                          finish()
                        }}
                      />
                    ) : (
                      <button
                        type="button"
                        className="chip-add"
                        aria-label={`Add shortcut for ${def.label}`}
                        onClick={() => {
                          setConflict(null)
                          setRec({ action: def.id, chord: null })
                        }}
                      >
                        + Add
                      </button>
                    )}
                    {!isDefault(view, def) && (
                      <button
                        type="button"
                        className="chip-reset"
                        aria-label={`Reset ${def.label}`}
                        onClick={() => resetAction(def)}
                      >
                        Reset
                      </button>
                    )}
                  </span>
                  {note?.action === def.id && (
                    <div className="conflict" role="status">
                      {note.text}
                    </div>
                  )}
                  {conflictHere && (
                    <div className="conflict" role="alert">
                      <span>
                        Used by <strong>{LABELS.get(conflictHere.other)}</strong>
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          edit((b) =>
                            bindChord(b, conflictHere.action, conflictHere.next, {
                              replacing: conflictHere.chord,
                              steal: true
                            })
                          )
                          finish()
                        }}
                      >
                        Replace
                      </button>
                      <button type="button" onClick={finish}>
                        Cancel
                      </button>
                    </div>
                  )}
                </div>
              )
            })}
          </section>
        )
      })}
      {fixed.length > 0 && (
        <section className="shortcut-group">
          <h3>Fixed keys</h3>
          {fixed.map((f) => (
            <div key={f.label} className="shortcut-row">
              <span className="shortcut-label">{f.label}</span>
              <span className="shortcut-chords">
                {f.keys.map((k) => (
                  <kbd key={k}>{k}</kbd>
                ))}
              </span>
            </div>
          ))}
        </section>
      )}
    </div>
  )
}
