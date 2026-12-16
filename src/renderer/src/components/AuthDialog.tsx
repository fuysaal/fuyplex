import { useState } from 'react'
import Dialog from './Dialog'
import { useArmed } from '../useArmed'
import type { AuthRequest } from '../../../shared/types'

interface Props {
  req: AuthRequest
  active: boolean
  onAnswer(value: string | null): void
}

export default function AuthDialog({ req, active, onAnswer }: Props): React.JSX.Element {
  const [value, setValue] = useState('')
  const armed = useArmed()
  const submit = (e: React.FormEvent): void => {
    e.preventDefault()
    if (!armed) return
    const v = value
    setValue('')
    onAnswer(v)
  }
  const cancel = (): void => {
    setValue('')
    onAnswer(null)
  }
  return (
    <Dialog active={active} label={req.title} onEscape={cancel}>
      <form onSubmit={submit}>
        <p className="dialog-text">{req.prompt}</p>
        <input
          data-autofocus
          className="field"
          type={req.echo ? 'text' : 'password'}
          autoComplete="off"
          spellCheck={false}
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        <div className="dialog-actions">
          <button type="button" onClick={cancel}>
            Cancel
          </button>
          <button type="submit" className="primary">
            OK
          </button>
        </div>
      </form>
    </Dialog>
  )
}
