import { useEffect, useState } from 'react'
import Dialog from './Dialog'
import type { FoundLine } from '../useWorkspace'

interface Props {
  active: boolean
  search(q: string): FoundLine[]
  onPick(f: FoundLine, len: number): void
  onClose(): void
}

/** Line text around the match, the match marked. */
function Snippet({ f, len }: { f: FoundLine; len: number }): React.JSX.Element {
  const from = Math.max(0, f.col - 40)
  return (
    <span className="found-text">
      {from > 0 ? '…' : ''}
      {f.text.slice(from, f.col)}
      <mark>{f.text.slice(f.col, f.col + len)}</mark>
      {f.text.slice(f.col + len, f.col + len + 80)}
    </span>
  )
}

/** Ctrl+Shift+F: text in the scrollback of every open terminal. */
export default function FindAllDialog({
  active,
  search,
  onPick,
  onClose
}: Props): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<FoundLine[]>([])
  const [sel, setSel] = useState(0)
  // Searching every buffer on each key would stall on huge scrollbacks.
  useEffect(() => {
    const t = setTimeout(() => {
      setFound(search(query))
      setSel(0)
    }, 150)
    return () => clearTimeout(t)
  }, [query, search])
  const len = query.length
  const tabs = new Set(found.map((f) => f.tabId)).size

  return (
    <Dialog
      active={active}
      label="Find in all terminals"
      variant="top"
      className="palette"
      onEscape={onClose}
    >
      <input
        data-autofocus
        className="field palette-input"
        placeholder="Find in all terminals"
        spellCheck={false}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            const d = e.key === 'ArrowDown' ? 1 : -1
            setSel((s) => Math.min(found.length - 1, Math.max(0, s + d)))
          } else if (e.key === 'Enter' && found[sel]) {
            e.preventDefault()
            onPick(found[sel], len)
          }
        }}
      />
      {query.trim() !== '' && (
        <div className="found-summary" role="status">
          {found.length === 0
            ? 'No match'
            : `${found.length}${found.length >= 500 ? '+' : ''} line${found.length === 1 ? '' : 's'} in ${tabs} tab${tabs === 1 ? '' : 's'}`}
        </div>
      )}
      <div className="palette-list" role="listbox">
        {found.map((f, i) => (
          <div
            key={`${f.paneId}:${f.line}`}
            role="option"
            aria-selected={i === sel}
            className={'palette-row' + (i === sel ? ' selected' : '')}
            onMouseMove={() => i !== sel && setSel(i)}
            onClick={() => onPick(f, len)}
          >
            <span className="found-tab">{f.tabTitle}</span>
            <Snippet f={f} len={len} />
          </div>
        ))}
      </div>
    </Dialog>
  )
}
