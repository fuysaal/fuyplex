import { useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import type { SearchAddon } from '@xterm/addon-search'

interface Props {
  /** Ref filled by the terminal effect; read only in handlers. */
  search: RefObject<SearchAddon | null>
  /** Bumped each time Ctrl+F is pressed so the input re-focuses and selects. */
  focusTick: number
  onClose(): void
}

export default function SearchBar({ search, focusTick, onClose }: Props): React.JSX.Element {
  const input = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [missing, setMissing] = useState(false)

  useEffect(() => {
    input.current?.focus()
    input.current?.select()
  }, [focusTick])

  const run = (q: string, backwards: boolean, incremental = false): void => {
    const addon = search.current
    if (!addon) return
    if (q === '') {
      addon.clearDecorations()
      setMissing(false)
      return
    }
    const found = backwards ? addon.findPrevious(q) : addon.findNext(q, { incremental })
    setMissing(!found)
  }

  return (
    <div className="search-bar" onMouseDown={(e) => e.stopPropagation()}>
      <input
        ref={input}
        className="search-input"
        aria-label="Search"
        value={query}
        spellCheck={false}
        onChange={(e) => {
          setQuery(e.target.value)
          run(e.target.value, false, true)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            search.current?.clearDecorations()
            onClose()
          } else if (e.key === 'Enter') {
            e.preventDefault()
            run(query, e.shiftKey)
          }
        }}
      />
      <span className="search-status">{missing ? 'no matches' : ''}</span>
    </div>
  )
}
