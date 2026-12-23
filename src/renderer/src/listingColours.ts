import type { IBufferLine, IDisposable, Terminal } from '@xterm/xterm'
import type { HighlightColor } from '../../shared/features'
import { listingMatch, type ListingKind } from '../../shared/listing'
import { schemeFor } from '../../shared/schemes'
import { attachScreenPaint } from './screenPaint'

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
  let look = get()
  return attachScreenPaint(
    t,
    (line) => {
      // Most lines are no listing: only those that are need the column of each character.
      if (!listingMatch(line.translateToString(true).trimEnd())) return []
      const { text, col } = lineText(line)
      const m = listingMatch(text)
      if (!m) return []
      const x0 = col[m.start]
      const x1 = (col[m.end - 1] ?? x0) + 1
      if (x0 === undefined || alreadyColoured(line, x0, x1)) return []
      const color = listingHex(look.palette[m.kind], look.scheme, look.theme)
      return [{ x: x0, width: x1 - x0, color }]
    },
    () => {
      look = get()
      return look.enabled
    }
  )
}
