import type { Terminal } from '@xterm/xterm'

/** The parts of xterm's own buffer that have no public call to change them. */
interface Internals {
  _core?: {
    _inputHandler?: { parse(data: string): unknown }
    buffer?: {
      ybase: number
      ydisp: number
      y: number
      lines: { length: number; pop(): unknown }
    }
  }
}

/**
 * Resizes a terminal so that its screen starts at the same line as the Windows console
 * host's, which paints its whole screen again after every resize. xterm rewraps screen and
 * history as one, the console host only its screen:
 * - wider: xterm fills the freed rows from the history, the host leaves them empty at the
 *   bottom. The lines that came down would be painted over, so they go back up.
 * - narrower: xterm moves lines into the history even with empty rows below the prompt,
 *   the host uses those rows first. The lines would show twice, so they come back down.
 */
export function resizeKeepingHistory(t: Terminal, resize: () => void): void {
  const b = t.buffer.active
  if (t.options.windowsPty?.backend !== 'conpty' || b.type !== 'normal') return resize()
  // The first line that starts on the screen; the row at the top may continue an older one.
  let row = 0
  while (row < t.rows - 1 && b.getLine(b.baseY + row)?.isWrapped) row++
  const marker = t.registerMarker(row - b.cursorY)
  const cols = t.cols
  resize()
  const core = (t as unknown as Internals)._core
  if (t.cols > cols) {
    // Output that still waits moves the cursor: measure behind it, and move the lines
    // before anything that was written after it.
    t.write('', () => {
      const line = marker?.line ?? -1
      marker?.dispose()
      if (line < 0 || t.buffer.active.type !== 'normal') return
      const down = Math.min(line - b.baseY, t.rows)
      if (down <= 0) return
      const y = Math.max(b.cursorY - down, 0)
      core?._inputHandler?.parse(
        `\x1b[${t.rows};1H${'\n'.repeat(down)}\x1b[${y + 1};${b.cursorX + 1}H`
      )
    })
    return
  }
  const line = marker?.line ?? -1
  marker?.dispose()
  if (line < 0 || t.cols === cols) return
  const inner = core?.buffer
  if (!inner) return
  let up = Math.min(b.baseY + row - line, b.baseY)
  if (up <= 0) return
  const following = b.viewportY === b.baseY
  for (; up > 0; up--) {
    const last = b.length - 1
    if (last <= b.baseY + b.cursorY || b.getLine(last)?.translateToString(true) !== '') break
    inner.lines.pop()
    inner.ybase--
    inner.y++
  }
  inner.ydisp = following ? inner.ybase : Math.min(inner.ydisp, inner.ybase)
  t.refresh(0, t.rows - 1)
}
