import type { IBufferLine, IDecoration, IDisposable, IMarker, Terminal } from '@xterm/xterm'

/** A stretch of one line to colour. */
export interface Span {
  x: number
  width: number
  color: string
}

interface Painted {
  marker: IMarker
  decos: IDecoration[]
  key: string
}

/**
 * Colours the lines on screen (and half a screen around them) with decorations, again
 * after output and scrolling. xterm goes through every decoration for every frame and
 * every line that leaves the history, so the rest of the history has none.
 */
export function attachScreenPaint(
  t: Terminal,
  spansOf: (line: IBufferLine) => Span[],
  /** Runs first in every pass; false = nothing is to be coloured now. */
  before: () => boolean
): IDisposable & { refresh(): void } {
  let painted: Painted[] = []
  let queued = false
  let disposed = false

  const drop = (p: Painted): void => {
    p.decos.forEach((d) => d.dispose())
    p.marker.dispose()
  }
  const clear = (): void => {
    painted.forEach(drop)
    painted = []
  }

  const pass = (): void => {
    queued = false
    if (disposed) return
    const on = before()
    const buf = t.buffer.active
    // Full-screen programs (vim, htop) are left alone; the normal screen keeps its colours.
    if (buf.type === 'alternate') return
    if (!on) return clear()

    const old = new Map<number, Painted>()
    for (const p of painted) {
      if (p.marker.isDisposed || old.has(p.marker.line)) drop(p)
      else old.set(p.marker.line, p)
    }
    painted = []
    const margin = Math.ceil(t.rows / 2)
    const cursor = buf.baseY + buf.cursorY
    const end = Math.min(buf.length, buf.viewportY + t.rows + margin)
    for (let y = Math.max(0, buf.viewportY - margin); y < end; y++) {
      const line = buf.getLine(y)
      const spans = line ? spansOf(line) : []
      if (spans.length === 0) continue
      const key = JSON.stringify(spans)
      const same = old.get(y)
      if (same?.key === key) {
        old.delete(y)
        painted.push(same)
        continue
      }
      const marker = t.registerMarker(y - cursor)
      if (!marker) continue
      const decos: IDecoration[] = []
      for (const s of spans) {
        const d = t.registerDecoration({
          marker,
          x: s.x,
          width: s.width,
          foregroundColor: s.color,
          layer: 'top'
        })
        if (d) decos.push(d)
      }
      painted.push({ marker, decos, key })
    }
    old.forEach(drop)
  }

  const queue = (): void => {
    if (queued || disposed) return
    queued = true
    requestAnimationFrame(pass)
  }
  // onRender also reports scrolling and resizing.
  const subs = [t.onWriteParsed(queue), t.onRender(queue)]
  return {
    refresh: queue,
    dispose: () => {
      disposed = true
      subs.forEach((s) => s.dispose())
      clear()
    }
  }
}
