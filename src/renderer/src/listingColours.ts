import type { IBufferLine, IDecoration, IDisposable, IMarker, Terminal } from '@xterm/xterm'
import type { HighlightColor } from '../../shared/features'
import { listingMatch, type ListingKind } from '../../shared/listing'
import { schemeFor } from '../../shared/schemes'

/** Palette slot of each colour: the bright eight on dark schemes, the normal ones on light. */
const SLOT: Record<HighlightColor, number> = {
  red: 1,
  green: 2,
  yellow: 3,
  blue: 4,
  magenta: 5,
  cyan: 6
}

/** Hex of a colour in the terminal's own scheme, so listings match the theme. */
export function listingHex(color: HighlightColor, scheme: string, theme: 'dark' | 'light'): string {
  const s = schemeFor(scheme, theme)
  return s.ansi[SLOT[color] + (s.light ? 0 : 8)]
}

/**
 * Text and the column of each character of one buffer line (wide characters take two
 * columns, so string positions and columns differ after one).
 */
function lineText(line: IBufferLine): { text: string; col: number[] } {
  let text = ''
  const col: number[] = []
  for (let x = 0; x < line.length; x++) {
    const ch = line.getCell(x)?.getChars() ?? ''
    if (ch === '') continue
    for (let i = 0; i < ch.length; i++) col.push(x)
    text += ch
  }
  return { text: text.trimEnd(), col }
}

/** The program already coloured some of these cells (ls --color, $PSStyle): keep its colours. */
function alreadyColoured(line: IBufferLine, from: number, to: number): boolean {
  for (let x = from; x < to; x++) {
    const c = line.getCell(x)
    if (c && !c.isFgDefault()) return true
  }
  return false
}

const MAX_LINES_PER_PASS = 400

export interface ListingLook {
  enabled: boolean
  palette: Record<ListingKind, HighlightColor>
  scheme: string
  theme: 'dark' | 'light'
}

/**
 * Colours file names in `ls -l` and `dir` output with decorations (the text is
 * untouched: copy, search and logs see plain text). Names a program has coloured
 * itself are left alone, as are full-screen programs.
 */
export function attachListingColours(
  t: Terminal,
  get: () => ListingLook
): IDisposable & { refresh(): void } {
  const lines = new Map<number, { marker: IMarker; deco: IDecoration }>()
  let scanned = 0
  let queued = false
  let lookKey = ''

  const clearLine = (y: number): void => {
    const l = lines.get(y)
    if (!l) return
    l.deco.dispose()
    l.marker.dispose()
    lines.delete(y)
  }

  const pass = (): void => {
    queued = false
    const look = get()
    const buf = t.buffer.active
    // A new palette or scheme repaints what is still kept.
    const key = JSON.stringify([look.palette, look.scheme, look.theme, look.enabled])
    if (key !== lookKey) {
      lookKey = key
      for (const y of [...lines.keys()]) clearLine(y)
      scanned = Math.max(0, buf.baseY + buf.cursorY - MAX_LINES_PER_PASS)
    }
    if (!look.enabled || buf.type === 'alternate') return
    const cursor = buf.baseY + buf.cursorY
    const from = Math.max(Math.min(scanned, cursor), cursor - MAX_LINES_PER_PASS)
    for (let y = from; y <= cursor; y++) {
      clearLine(y)
      const line = buf.getLine(y)
      if (!line) continue
      const { text, col } = lineText(line)
      const m = listingMatch(text)
      if (!m) continue
      const x0 = col[m.start]
      const x1 = (col[m.end - 1] ?? x0) + 1
      if (x0 === undefined || alreadyColoured(line, x0, x1)) continue
      const marker = t.registerMarker(y - cursor)
      if (!marker) continue
      const deco = t.registerDecoration({
        marker,
        x: x0,
        width: x1 - x0,
        foregroundColor: listingHex(look.palette[m.kind], look.scheme, look.theme),
        layer: 'top'
      })
      if (!deco) {
        marker.dispose()
        continue
      }
      lines.set(y, { marker, deco })
      marker.onDispose(() => lines.delete(y))
    }
    scanned = cursor
  }

  const queue = (): void => {
    if (queued) return
    queued = true
    requestAnimationFrame(pass)
  }
  const sub = t.onWriteParsed(queue)
  const reset = t.onScroll(() => {
    if (t.buffer.active.length < scanned) scanned = 0
  })
  return {
    // Settings changed: a new palette or scheme repaints on the next frame.
    refresh: queue,
    dispose: () => {
      sub.dispose()
      reset.dispose()
      for (const y of [...lines.keys()]) clearLine(y)
    }
  }
}
