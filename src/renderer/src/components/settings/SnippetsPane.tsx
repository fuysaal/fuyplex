import { useEffect, useState } from 'react'
import type { Snippet, SnippetInput } from '../../../../shared/types'
import { parseMacro } from '../../../../shared/macro'

interface Props {
  /** Called after every change so the palette shows the new list. */
  onChanged(): void
}

const EMPTY: SnippetInput = { name: '', command: '', run: false }

/** Saved commands: typed into the focused terminal from the palette (Ctrl+K). */
export default function SnippetsPane({ onChanged }: Props): React.JSX.Element {
  const [items, setItems] = useState<Snippet[]>([])
  const [form, setForm] = useState<SnippetInput>(EMPTY)
  const [error, setError] = useState<string | null>(null)

  const reload = (): void => {
    window.fuyplex.listSnippets().then(setItems, () => setItems([]))
  }
  useEffect(reload, [])

  const parsed = form.macro ? parseMacro(form.command) : null
  const save = (): void => {
    if (form.name.trim() === '' || form.command === '') {
      setError('Name and command are required')
      return
    }
    if (parsed && !parsed.ok) {
      setError(`Macro line ${parsed.line}: ${parsed.error}`)
      return
    }
    window.fuyplex.saveSnippet(form).then(
      () => {
        setForm(EMPTY)
        setError(null)
        reload()
        onChanged()
      },
      () => setError('Could not save (name up to 80, command up to 10,000 characters)')
    )
  }

  return (
    <div>
      <h2 className="pane-title">Snippets</h2>
      <p className="hint">
        Commands you use often. Find them in the palette (Ctrl+K) or put them on the button bar
        under the tabs; they are typed into the focused terminal, or into every pane while the tab
        broadcasts. A macro runs several steps and can wait for the server&apos;s answer.
      </p>
      <ul className="snippet-list" aria-label="Saved snippets">
        {items.map((s) => (
          <li key={s.id} className="snippet-row">
            <div className="snippet-text">
              <span className="snippet-name">{s.name}</span>
              <code className="snippet-cmd">{s.command}</code>
            </div>
            {s.macro && <span className="snippet-tag">macro</span>}
            {s.bar && <span className="snippet-tag">button</span>}
            {s.run && !s.macro && <span className="snippet-tag">runs</span>}
            <button type="button" onClick={() => setForm({ ...s })}>
              Edit
            </button>
            <button
              type="button"
              className="danger-text"
              aria-label={`Delete ${s.name}`}
              onClick={() =>
                void window.fuyplex.removeSnippet(s.id).then(() => {
                  reload()
                  onChanged()
                })
              }
            >
              Delete
            </button>
          </li>
        ))}
        {items.length === 0 && <li className="hint">No snippets yet.</li>}
      </ul>
      <h3 className="pane-subtitle">{form.id ? 'Edit snippet' : 'New snippet'}</h3>
      <label>
        Name
        <input
          className="field"
          value={form.name}
          maxLength={80}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
        />
      </label>
      <label>
        {form.macro ? 'Macro steps' : 'Command'}
        <textarea
          className="field snippet-input"
          value={form.command}
          spellCheck={false}
          rows={form.macro ? 8 : 3}
          placeholder={form.macro ? 'ssh admin@{{Host}}\nwait: password:\nask: Host\n…' : undefined}
          maxLength={10_000}
          onChange={(e) => setForm({ ...form, command: e.target.value })}
        />
      </label>
      <label className="check">
        <input
          type="checkbox"
          checked={!!form.macro}
          onChange={(e) => setForm({ ...form, macro: e.target.checked })}
        />
        Macro (several steps)
      </label>
      {form.macro ? (
        <div className="macro-help">
          <p className="hint">Each line is a step:</p>
          <ul>
            <li>
              <code>a command</code> is typed and run (Enter)
            </li>
            <li>
              <code>send: text</code> types text without Enter
            </li>
            <li>
              <code>wait: text</code> waits until the output shows text (30 s;{' '}
              <code>wait 90: text</code> for longer)
            </li>
            <li>
              <code>sleep: 2</code> pauses 2 seconds
            </li>
            <li>
              <code>ask: Host</code> asks you for a value, used later as <code>{'{{Host}}'}</code>
            </li>
            <li>
              <code># note</code> is skipped
            </li>
          </ul>
          {parsed && !parsed.ok && form.command !== '' && (
            <p className="form-error">
              Line {parsed.line}: {parsed.error}
            </p>
          )}
          {parsed?.ok && (
            <p className="hint">
              {parsed.steps.length} step(s). Click a running button again to stop it.
            </p>
          )}
        </div>
      ) : (
        <label className="check">
          <input
            type="checkbox"
            checked={form.run}
            onChange={(e) => setForm({ ...form, run: e.target.checked })}
          />
          Press Enter after typing it
        </label>
      )}
      <label className="check">
        <input
          type="checkbox"
          checked={!!form.bar}
          onChange={(e) => setForm({ ...form, bar: e.target.checked })}
        />
        Show on the button bar
      </label>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="dialog-actions">
        {form.id && (
          <button type="button" onClick={() => setForm(EMPTY)}>
            Cancel
          </button>
        )}
        <button type="button" className="primary" onClick={save}>
          {form.id ? 'Save snippet' : 'Add snippet'}
        </button>
      </div>
    </div>
  )
}
