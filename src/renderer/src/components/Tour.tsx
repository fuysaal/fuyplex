import { useCallback, useEffect, useRef, useState } from 'react'

import { TOUR_STEPS, dialogOpen, type TourStep } from './tourSteps'

interface Box {
  top: number
  left: number
  width: number
  height: number
}

const PAD = 6
const CARD_W = 320

function boxOf(sel: string | undefined): Box | null {
  if (!sel) return null
  const el = document.querySelector<HTMLElement>(sel)
  if (!el) return null
  const r = el.getBoundingClientRect()
  if (r.width === 0 || r.height === 0) return null
  return {
    top: r.top - PAD,
    left: r.left - PAD,
    width: r.width + PAD * 2,
    height: r.height + PAD * 2
  }
}

/** Below the light when there is room, otherwise above; kept inside the window. */
function cardAt(b: Box | null, cardH: number): { top: number; left: number } {
  const vw = window.innerWidth
  const vh = window.innerHeight
  if (!b) return { top: vh - cardH - 24, left: Math.max(12, (vw - CARD_W) / 2) }
  const below = b.top + b.height + 12
  const top = below + cardH < vh - 12 ? below : Math.max(12, b.top - cardH - 12)
  const left = Math.min(Math.max(12, b.left + b.width / 2 - CARD_W / 2), vw - CARD_W - 12)
  return { top, left }
}

interface Props {
  onEnd(finished: boolean): void
  steps?: readonly TourStep[]
}

/**
 * Guided tour: a light that moves to one part of the window at a time, with a card that
 * says what it does. Most steps move on by themselves once the user has tried them
 * (a new tab, a split, the hosts panel...); "Next" skips a step. The tour never takes
 * the keyboard away from the terminal, and it waits while a dialog is open.
 */
export default function Tour({ onEnd, steps = TOUR_STEPS }: Props): React.JSX.Element | null {
  const [i, setI] = useState(0)
  const [box, setBox] = useState<Box | null>(null)
  const [hidden, setHidden] = useState(false)
  const [cleared, setCleared] = useState(false)
  const [cardH, setCardH] = useState(160)
  const card = useRef<HTMLDivElement>(null)
  const step = steps[i]
  const last = i === steps.length - 1

  const go = useCallback(
    (n: number) => {
      if (n >= steps.length) return onEnd(true)
      setCleared(false)
      setI(Math.max(0, n))
    },
    [steps.length, onEnd]
  )

  // Follow the target and watch for the step being done.
  useEffect(() => {
    const base = step.baseline?.() ?? 0
    let timer: ReturnType<typeof setTimeout> | null = null
    const tick = (): void => {
      setHidden(dialogOpen())
      setBox(boxOf(step.target))
      if (!timer && step.done?.(base)) {
        setCleared(true)
        // A moment to see the tick before the light moves on.
        timer = setTimeout(() => go(i + 1), 650)
      }
    }
    tick()
    const t = setInterval(tick, 200)
    window.addEventListener('resize', tick)
    return () => {
      clearInterval(t)
      window.removeEventListener('resize', tick)
      if (timer) clearTimeout(timer)
    }
  }, [step, i, go])

  useEffect(() => {
    if (card.current) setCardH(card.current.offsetHeight)
  }, [i, cleared])

  const pos = cardAt(box, cardH)
  return (
    <div className={'tour' + (hidden ? ' tour-waiting' : '')}>
      <div
        className={'tour-light' + (box ? '' : ' tour-light-off')}
        style={
          box ?? { top: window.innerHeight / 2, left: window.innerWidth / 2, width: 0, height: 0 }
        }
        aria-hidden="true"
        key={box ? 'on' : 'off'}
      />
      <div
        ref={card}
        className="tour-card"
        role="dialog"
        aria-modal="false"
        aria-label="Guided tour"
        style={{ top: pos.top, left: pos.left, width: CARD_W }}
      >
        <p className="tour-progress">
          {steps.map((s, n) => (
            <span key={s.id} className={'tour-dot' + (n === i ? ' on' : n < i ? ' past' : '')} />
          ))}
          <span className="tour-count">
            {i + 1} of {steps.length}
          </span>
        </p>
        <h3 className="tour-title" key={step.id}>
          {step.title}
        </h3>
        <p className="tour-body">{step.body}</p>
        {step.tryIt && (
          <p className={'tour-try' + (cleared ? ' cleared' : '')} role="status">
            {cleared ? 'Done' : `Try it: ${step.tryIt}`}
          </p>
        )}
        <div className="tour-actions">
          <button type="button" className="link" onClick={() => onEnd(false)}>
            Skip tour
          </button>
          <span className="tour-spacer" />
          {i > 0 && (
            <button type="button" onClick={() => go(i - 1)}>
              Back
            </button>
          )}
          <button type="button" className="primary" onClick={() => go(i + 1)}>
            {last ? 'Finish' : step.done ? 'Skip step' : 'Next'}
          </button>
        </div>
      </div>
    </div>
  )
}
