import type { IMarker, Terminal } from '@xterm/xterm'

/** Commands remembered per terminal (xterm moves every marker when history is trimmed). */
const MAX_COMMANDS = 100
/** How long the line jumped to stays lit (matches .command-jump in theme.css). */
const FLASH_MS = 1200

interface Command {
  start: IMarker
  /** Where the next prompt began; null while the command runs. */
  end: IMarker | null
  /** The output had no line break at its end: the marker's own row is still output. */
  endInclusive: boolean
}

export interface CommandMarks {
  /** Enter was pressed on a command whose line begins at this buffer row. */
  started(row: number): void
  /** The prompt is back. `guessed`: seen from the output, so the cursor is on the prompt. */
  finished(guessed: boolean): void
  /** Scrolls to the previous (-1) or next (1) command. */
  jump(dir: -1 | 1): void
  /** Selects the output of the command jumped to, else of the last one. */
  selectOutput(): boolean
  dispose(): void
}

/**
 * Index in `rows` (ascending) of the command before or after row `from`, else -1.
 */
export function nextCommand(rows: readonly number[], from: number, dir: -1 | 1): number {
  if (dir === 1) return rows.findIndex((r) => r > from)
  for (let i = rows.length - 1; i >= 0; i--) if (rows[i] < from) return i
  return -1
}

interface Lines {
  getLine(
    row: number
  ): { isWrapped: boolean; translateToString(trim?: boolean): string } | undefined
}

/**
 * Rows holding the output of the command typed at row `start`, up to (not including)
 * `end`: without the command's own wrapped lines and the blank lines at the end.
 */
export function outputRows(
  b: Lines,
  start: number,
  end: number
): { from: number; to: number } | null {
  let from = start + 1
  while (from < end && b.getLine(from)?.isWrapped) from++
  let to = end - 1
  while (to >= from && (b.getLine(to)?.translateToString(true) ?? '').trim() === '') to--
  return to >= from ? { from, to } : null
}

/** Remembers where commands were typed, to move between them and select their output. */
export function attachCommandMarks(t: Terminal): CommandMarks {
  let commands: Command[] = []
  /** The command last jumped to, valid while the view has not been scrolled since. */
  let at: { cmd: Command; viewport: number } | null = null

  const drop = (c: Command): void => {
    c.start.dispose()
    c.end?.dispose()
  }
  /** Forgets commands whose lines left the history. */
  const live = (): Command[] => {
    commands = commands.filter((c) => {
      if (!c.start.isDisposed && c.start.line >= 0) return true
      drop(c)
      return false
    })
    return commands
  }
  const running = (): Command | null => {
    const last = commands[commands.length - 1]
    return last && !last.end ? last : null
  }
  const flash = (marker: IMarker): void => {
    const d = t.registerDecoration({ marker, width: t.cols })
    if (!d) return
    d.onRender((el) => el.classList.add('command-jump'))
    setTimeout(() => d.dispose(), FLASH_MS)
  }

  return {
    started(row) {
      const b = t.buffer.active
      if (b.type !== 'normal') return
      // The screen was cleared and written again: what was marked there is gone.
      for (const c of live()) if (c.start.line >= row) drop(c)
      live()
      const start = t.registerMarker(row - (b.baseY + b.cursorY))
      if (!start) return
      commands.push({ start, end: null, endInclusive: false })
      while (commands.length > MAX_COMMANDS) drop(commands.shift()!)
      at = null
    },
    finished(guessed) {
      const c = running()
      if (!c || t.buffer.active.type !== 'normal') return
      c.end = t.registerMarker(0) ?? null
      c.endInclusive = !guessed && t.buffer.active.cursorX > 0
    },
    jump(dir) {
      const b = t.buffer.active
      if (b.type !== 'normal') return
      const list = live()
      const kept = at && at.viewport === b.viewportY && list.includes(at.cmd) ? at.cmd : null
      const bottom = b.viewportY >= b.baseY
      const from = kept ? kept.start.line : bottom ? Infinity : b.viewportY
      const i = nextCommand(
        list.map((c) => c.start.line),
        from,
        dir
      )
      if (i < 0) {
        if (dir === 1) {
          at = null
          t.scrollToBottom()
        }
        return
      }
      t.scrollToLine(list[i].start.line)
      at = { cmd: list[i], viewport: b.viewportY }
      flash(list[i].start)
    },
    selectOutput() {
      const b = t.buffer.active
      if (b.type !== 'normal') return false
      const list = live()
      const seen = (c: Command): boolean =>
        c.start.line >= b.viewportY && c.start.line < b.viewportY + t.rows
      const c = at && list.includes(at.cmd) && seen(at.cmd) ? at.cmd : list[list.length - 1]
      if (!c) return false
      const end =
        c.end && !c.end.isDisposed
          ? c.end.line + (c.endInclusive ? 1 : 0)
          : c.end
            ? c.start.line // its end was cleared away
            : b.baseY + b.cursorY + 1
      const rows = outputRows(b, c.start.line, end)
      if (!rows) return false
      if (rows.to < b.viewportY || rows.from >= b.viewportY + t.rows) t.scrollToLine(c.start.line)
      t.selectLines(rows.from, rows.to)
      return true
    },
    dispose() {
      commands.forEach(drop)
      commands = []
      at = null
    }
  }
}
