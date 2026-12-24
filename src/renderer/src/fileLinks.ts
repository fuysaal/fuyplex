import type { IBufferLine, IDisposable, ILink, Terminal } from '@xterm/xterm'
import { ctrlHeld } from './keys/keybindings'

export interface FoundPath {
  /** Index in the text of the path's first character, and just past its last. */
  start: number
  end: number
  path: string
}

/** Wrapped rows read around the one under the mouse. */
const MAX_WRAP = 12

const ROOTED = /^(?:[A-Za-z]:[\\/]|~[\\/]|\.\.?[\\/])[^\\/]/
/** /a/b: a single part (/help, /s) is more often an option than a folder. */
const POSIX = /^\/[^/]+\/[^/]/
/** src/main/app.ts: has a separator and ends in a file extension ("and/or" does not). */
const RELATIVE = /^[^\\/:]+[\\/](?:.*[\\/])?[^\\/]*\.[A-Za-z][A-Za-z0-9]{0,9}$/

const isPath = (s: string): boolean =>
  !s.includes('://') &&
  !/^[\\/]{2}/.test(s) &&
  (ROOTED.test(s) || POSIX.test(s) || RELATIVE.test(s))

/** File and folder paths in one line of output. A :line:column at the end is left out. */
export function findPaths(text: string): FoundPath[] {
  const out: FoundPath[] = []
  // In quotes a path may hold spaces.
  const rest = text.replace(/(["'])(.*?)\1/g, (all, _q: string, inner: string, at: number) => {
    if (!(ROOTED.test(inner) || POSIX.test(inner)) || !isPath(inner)) return all
    out.push({ start: at + 1, end: at + 1 + inner.length, path: inner })
    return ' '.repeat(all.length)
  })
  for (const m of rest.matchAll(/[^\s"'`<>|*?()[\]{},;]+/g)) {
    let s = m[0]
    if (s.includes('://')) continue
    const colon = s.indexOf(':', 2)
    if (colon > 0) s = s.slice(0, colon)
    // The full stop of a sentence, but not "..".
    s = s.replace(/([^./\\])\.+$/, '$1')
    if (isPath(s)) out.push({ start: m.index, end: m.index + s.length, path: s })
  }
  return out.sort((a, b) => a.start - b.start)
}

/** Ctrl+click on a path in the output calls `open` with it. */
export function attachFileLinks(
  t: Terminal,
  enabled: () => boolean,
  open: (path: string) => void
): IDisposable {
  return t.registerLinkProvider({
    provideLinks(y, done) {
      if (!enabled()) return done(undefined)
      const b = t.buffer.active
      let first = y - 1
      while (first > 0 && y - 1 - first < MAX_WRAP && b.getLine(first)?.isWrapped) first--
      let text = ''
      /** The cell each UTF-16 unit of `text` is drawn in. */
      const cells: Array<{ x: number; y: number; width: number }> = []
      for (let row = first; row < first + 2 * MAX_WRAP; row++) {
        const line: IBufferLine | undefined = b.getLine(row)
        if (!line || (row > first && !line.isWrapped)) break
        for (let x = 0; x < line.length; x++) {
          const cell = line.getCell(x)
          const width = cell?.getWidth() ?? 1
          if (!cell || width === 0) continue // second half of a wide character
          const chars = cell.getChars() || ' '
          text += chars
          for (let i = 0; i < chars.length; i++) cells.push({ x: x + 1, y: row + 1, width })
        }
      }
      const links: ILink[] = []
      for (const p of findPaths(text)) {
        const from = cells[p.start]
        const to = cells[p.end - 1]
        if (y < from.y || y > to.y) continue
        links.push({
          text: p.path,
          range: { start: { x: from.x, y: from.y }, end: { x: to.x + to.width - 1, y: to.y } },
          activate: (e) => {
            if (ctrlHeld(e) && enabled()) open(p.path)
          }
        })
      }
      done(links.length > 0 ? links : undefined)
    }
  })
}
