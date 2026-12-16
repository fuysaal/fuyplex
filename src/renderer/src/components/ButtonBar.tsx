import type { Snippet } from '../../../shared/types'
import type { MacroState } from '../useMacro'
import { PlayIcon, PlusIcon } from './Icons'

interface Props {
  snippets: Snippet[]
  macro: MacroState
  onEdit(): void
}

/** One-click commands and macros (snippets marked "Show on the button bar"). */
export default function ButtonBar({ snippets, macro, onEdit }: Props): React.JSX.Element {
  return (
    <div className="button-bar" role="toolbar" aria-label="Button bar">
      {snippets.map((s) => {
        const on = macro.running === s.id
        return (
          <button
            key={s.id}
            className={'bar-button' + (on ? ' running' : '')}
            title={on ? 'Running: click to stop' : s.command}
            aria-label={on ? `Stop ${s.name}` : s.name}
            disabled={macro.running !== null && !on}
            onClick={() => (on ? macro.stop() : macro.run(s))}
          >
            {s.macro && <PlayIcon size={10} />}
            <span>{s.name}</span>
          </button>
        )
      })}
      <button
        className="bar-button bar-add"
        aria-label="Edit buttons"
        title="Edit buttons"
        onClick={onEdit}
      >
        <PlusIcon size={12} />
      </button>
      {macro.status && (
        <span className={'bar-status' + (macro.status.error ? ' error' : '')} role="status">
          {macro.status.text}
        </span>
      )}
    </div>
  )
}
