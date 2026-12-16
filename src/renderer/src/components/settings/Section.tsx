import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { ChevronIcon } from '../Icons'
import { CLOSE_EVENT, REVEAL_EVENT, closeSiblings } from './revealSetting'
import { onCount } from './summary'

/**
 * A group of settings that folds away. The title line says what is inside and how it
 * is set (`summary`), so a closed section still tells the user enough. The settings
 * stay in the page while closed (inert), so search can find and open them.
 * Without `summary` / `risky`, both are read from the switches and risk badges inside.
 * Opening one folds the others beside it (one open group per pane).
 */
export function Section({
  title,
  summary,
  risky,
  defaultOpen = false,
  attention = false,
  children
}: {
  title: string
  /** Short state shown on the title line, e.g. "On" or "2 of 3 on". */
  summary?: React.ReactNode
  /** A setting inside lowers security: show the amber dot on the title. */
  risky?: boolean
  defaultOpen?: boolean
  /** Something inside needs the user now (e.g. the sync file changed): unfold. */
  attention?: boolean
  children: React.ReactNode
}): React.JSX.Element {
  const [open, setOpen] = useState(defaultOpen || attention)
  // Unfold when `attention` turns on (adjusted during render, not in an effect).
  const [seenAttention, setSeenAttention] = useState(attention)
  if (attention !== seenAttention) {
    setSeenAttention(attention)
    if (attention) setOpen(true)
  }
  const ref = useRef<HTMLElement>(null)
  const bodyId = useId()
  const inner = useRef<HTMLDivElement>(null)
  const [auto, setAuto] = useState<{ summary: string | null; risky: boolean }>({
    summary: null,
    risky: false
  })

  // After every render: what the switches inside say, unless the caller said it.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- on purpose after every render: the switches inside change with the parent's draft; the guard above stops the loop
  useLayoutEffect(() => {
    const el = inner.current
    if (!el) return
    const boxes = [...el.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')]
    const next = {
      summary: boxes.length ? onCount(boxes.map((b) => b.checked)) : null,
      risky: el.querySelector('.risk-badge') !== null
    }
    if (next.summary !== auto.summary || next.risky !== auto.risky) setAuto(next)
  })
  const shownSummary = summary !== undefined ? summary : (auto.summary ?? undefined)
  const shownRisky = risky ?? auto.risky

  // A group that unfolds by itself also folds the one open beside it.
  useEffect(() => {
    if (attention && ref.current) closeSiblings(ref.current)
  }, [attention])

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const reveal = (): void => {
      closeSiblings(el)
      setOpen(true)
    }
    const close = (): void => setOpen(false)
    el.addEventListener(REVEAL_EVENT, reveal)
    el.addEventListener(CLOSE_EVENT, close)
    return () => {
      el.removeEventListener(REVEAL_EVENT, reveal)
      el.removeEventListener(CLOSE_EVENT, close)
    }
  }, [])

  return (
    <section ref={ref} className={`set-section${open ? ' open' : ''}`}>
      <button
        type="button"
        className="set-section-head"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => {
          // One group open at a time: the page does not keep growing downwards.
          if (!open && ref.current) closeSiblings(ref.current)
          setOpen(!open)
          // Bring a section that unfolds below the fold into view once it has opened.
          if (!open)
            setTimeout(
              () => ref.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }),
              320
            )
        }}
      >
        <ChevronIcon className="set-section-chevron" />
        <span className="set-section-title">{title}</span>
        {shownSummary !== undefined && <span className="set-section-summary">{shownSummary}</span>}
        {shownRisky && <span className="nav-risk-dot" title="A setting here lowers security" />}
      </button>
      <div id={bodyId} className="set-section-body" inert={!open}>
        <div className="set-section-inner" ref={inner}>
          {children}
        </div>
      </div>
    </section>
  )
}
