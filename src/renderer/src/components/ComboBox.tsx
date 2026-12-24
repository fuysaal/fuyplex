import { useId, useLayoutEffect, useRef, useState } from 'react'
import { comboChoices, comboPlace, type ComboOption } from './comboChoices'

type InputProps = Omit<
  React.InputHTMLAttributes<HTMLInputElement>,
  'value' | 'onChange' | 'list' | 'role'
>

/** A text box with a list of suggestions; any other text may still be typed. */
export function ComboBox({
  value,
  onChange,
  options,
  ...input
}: {
  value: string
  onChange: (value: string) => void
  options: ComboOption[]
} & InputProps): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState(false)
  const [active, setActive] = useState(-1)
  const [pos, setPos] = useState<React.CSSProperties | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const listId = useId()
  const shown = open ? comboChoices(options, value, typed) : []

  const show = (): void => {
    setTyped(false)
    setActive(-1)
    setOpen(true)
  }
  const pick = (o: ComboOption): void => {
    onChange(o.value)
    setOpen(false)
  }

  // The list is fixed to the window so a scrolling pane or dialog cannot clip it.
  useLayoutEffect(() => {
    if (!open) return
    const place = (): void => {
      const r = box.current?.getBoundingClientRect()
      if (r) setPos({ left: r.left, minWidth: r.width, ...comboPlace(r, window.innerHeight) })
    }
    place()
    const close = (e: Event): void => {
      if (e.target instanceof Node && box.current?.contains(e.target)) return
      setOpen(false)
    }
    window.addEventListener('resize', place)
    window.addEventListener('scroll', close, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', close, true)
    }
  }, [open])

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!open) return show()
      const n = shown.length
      if (n === 0) return
      const next = e.key === 'ArrowDown' ? (active + 1) % n : active <= 0 ? n - 1 : active - 1
      setActive(next)
      // A long list scrolls: the marked choice stays in sight.
      document.getElementById(`${listId}-${next}`)?.scrollIntoView?.({ block: 'nearest' })
    } else if (e.key === 'Enter' && open && active >= 0 && active < shown.length) {
      e.preventDefault()
      pick(shown[active])
    } else if (e.key === 'Escape' && open) {
      // Close the list only, not the dialog around it.
      e.preventDefault()
      e.stopPropagation()
      setOpen(false)
    }
    input.onKeyDown?.(e)
  }

  return (
    <div className="combo" ref={box}>
      <input
        {...input}
        ref={inputRef}
        className={input.className ?? 'field'}
        value={value}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
        onChange={(e) => {
          onChange(e.target.value)
          setTyped(true)
          setActive(-1)
          setOpen(true)
        }}
        onClick={(e) => {
          if (!open) show()
          input.onClick?.(e)
        }}
        onKeyDown={onKeyDown}
        onBlur={(e) => {
          setOpen(false)
          input.onBlur?.(e)
        }}
      />
      {options.length > 0 && (
        <button
          type="button"
          className="combo-toggle"
          tabIndex={-1}
          aria-label="Show choices"
          disabled={input.disabled}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            if (open) setOpen(false)
            else {
              inputRef.current?.focus()
              show()
            }
          }}
        >
          ▾
        </button>
      )}
      {open && shown.length > 0 && (
        <ul id={listId} className="combo-list" role="listbox" style={pos ?? undefined}>
          {shown.map((o, i) => (
            <li
              key={o.value}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={o.value === value}
              className={i === active ? 'active' : undefined}
              onMouseDown={(e) => {
                e.preventDefault()
                pick(o)
              }}
              onMouseEnter={() => setActive(i)}
            >
              <span className="combo-value">{o.text ?? o.value}</span>
              {o.label && o.label !== o.value && <span className="combo-label">{o.label}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
