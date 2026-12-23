import { useEffect, useRef, useState } from 'react'

/** Movement (px) that turns a press on a tab into a drag. */
const START_PX = 6

/**
 * Place the dragged tab should take, or null to stay. A neighbour gives way once the pointer
 * is past its middle, so tabs of different widths do not swap back and forth.
 */
export function placeAt(
  boxes: ReadonlyArray<{ left: number; width: number }>,
  from: number,
  x: number
): number | null {
  let to = from
  while (to > 0 && x < boxes[to - 1].left + boxes[to - 1].width / 2) to--
  if (to === from)
    while (to < boxes.length - 1 && x > boxes[to + 1].left + boxes[to + 1].width / 2) to++
  return to === from ? null : to
}

/** Distance below the tab bar from which a dragged tab leaves the window. */
const AWAY_PX = 80

/** Is the pointer where a dropped tab leaves its window: outside, or well below the bar? */
export function isAway(
  at: { x: number; y: number },
  win: { width: number; height: number },
  barBottom: number
): boolean {
  return (
    at.x < 0 || at.y < 0 || at.x >= win.width || at.y >= Math.min(win.height, barBottom + AWAY_PX)
  )
}

export interface TabDrag {
  /** Tab being dragged, or null. */
  id: string | null
  /** Released here, the tab goes to another window. */
  away: boolean
  start(id: string, e: { clientX: number; clientY: number }): void
}

/**
 * Drag a tab along the bar to reorder it, or away from the bar to another window. Escape or
 * a lost window ends the drag.
 */
export function useTabDrag(
  onMove: (id: string, to: number) => void,
  onDetach: (id: string, at: { x: number; y: number }) => void
): TabDrag {
  const [id, setId] = useState<string | null>(null)
  const [away, setAway] = useState(false)
  const move = useRef(onMove)
  const detach = useRef(onDetach)
  const end = useRef<(() => void) | null>(null)
  useEffect(() => {
    move.current = onMove
    detach.current = onDetach
  })
  useEffect(() => () => end.current?.(), [])
  const start: TabDrag['start'] = (tab, at) => {
    end.current?.()
    let on = false
    const awayAt = (e: MouseEvent): boolean =>
      isAway(
        { x: e.clientX, y: e.clientY },
        { width: window.innerWidth, height: window.innerHeight },
        document.querySelector('.tabs')?.getBoundingClientRect().bottom ?? 0
      )
    const onUp = (e: MouseEvent): void => {
      const out = on && awayAt(e)
      stop()
      if (out) detach.current(tab, { x: e.screenX, y: e.screenY })
    }
    const onMouse = (e: MouseEvent): void => {
      // Released outside, where no mouseup was seen.
      if ((e.buttons & 1) === 0) return stop()
      if (!on) {
        if (Math.hypot(e.clientX - at.clientX, e.clientY - at.clientY) < START_PX) return
        on = true
        setId(tab)
      }
      const tabs = [...document.querySelectorAll<HTMLElement>('.tabs [data-tab]')]
      const from = tabs.findIndex((t) => t.dataset.tab === tab)
      if (from < 0) return stop()
      const out = awayAt(e)
      setAway(out)
      if (out) return
      const to = placeAt(
        tabs.map((t) => t.getBoundingClientRect()),
        from,
        e.clientX
      )
      if (to !== null) move.current(tab, to)
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || !on) return
      e.preventDefault()
      e.stopPropagation()
      stop()
    }
    const stop = (): void => {
      window.removeEventListener('mousemove', onMouse)
      window.removeEventListener('mouseup', onUp)
      window.removeEventListener('blur', stop)
      window.removeEventListener('keydown', onKey, true)
      end.current = null
      setId(null)
      setAway(false)
    }
    window.addEventListener('mousemove', onMouse)
    window.addEventListener('mouseup', onUp)
    window.addEventListener('blur', stop)
    window.addEventListener('keydown', onKey, true)
    end.current = stop
  }
  return { id, away, start }
}
