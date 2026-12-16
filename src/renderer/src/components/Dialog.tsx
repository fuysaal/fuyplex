import { useEffect, useRef } from 'react'

interface Props {
  /** Only the top-most dialog is active; others stay mounted but hidden. */
  active: boolean
  label: string
  onEscape(): void
  variant?: 'center' | 'top'
  className?: string
  children: React.ReactNode
}

const FOCUSABLE = 'input:not([disabled]), select, button:not([disabled]), [tabindex="0"]'

export default function Dialog({
  active,
  label,
  onEscape,
  variant = 'center',
  className = '',
  children
}: Props): React.JSX.Element {
  const panel = useRef<HTMLDivElement>(null)
  const escape = useRef(onEscape)
  useEffect(() => {
    escape.current = onEscape
  })

  useEffect(() => {
    if (!active) return
    const el = panel.current
    const target =
      el?.querySelector<HTMLElement>('[data-autofocus]') ??
      el?.querySelector<HTMLElement>(FOCUSABLE)
    target?.focus()
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      // An open suggestion list closes first; the next Escape closes the dialog.
      const t = e.target as HTMLElement | null
      if (t?.getAttribute?.('role') === 'combobox' && t.getAttribute('aria-expanded') === 'true')
        return
      e.preventDefault()
      e.stopPropagation()
      escape.current()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [active])

  const trapTab = (e: React.KeyboardEvent): void => {
    if (e.key !== 'Tab' || !panel.current) return
    const items = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)]
    if (items.length === 0) return
    const first = items[0]
    const last = items[items.length - 1]
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault()
      first.focus()
    }
  }

  return (
    <div className={`overlay ${variant}`} hidden={!active}>
      <div
        ref={panel}
        className={`dialog ${className}`}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        onKeyDown={trapTab}
      >
        {children}
      </div>
    </div>
  )
}
