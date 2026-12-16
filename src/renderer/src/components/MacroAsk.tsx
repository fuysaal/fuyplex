import { useState } from 'react'
import Dialog from './Dialog'

/** A macro's ask: step. Enter answers, Esc stops the macro. */
export default function MacroAsk({
  label,
  onAnswer
}: {
  label: string
  onAnswer(v: string | null): void
}): React.JSX.Element {
  const [v, setV] = useState('')
  return (
    <Dialog active label="Macro input" onEscape={() => onAnswer(null)}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          onAnswer(v)
        }}
      >
        <h2 className="dialog-title">Macro input</h2>
        <label>
          {label}
          <input
            data-autofocus
            className="field"
            value={v}
            onChange={(e) => setV(e.target.value)}
          />
        </label>
        <div className="dialog-actions">
          <button type="button" onClick={() => onAnswer(null)}>
            Stop macro
          </button>
          <button type="submit" className="primary">
            Continue
          </button>
        </div>
      </form>
    </Dialog>
  )
}
