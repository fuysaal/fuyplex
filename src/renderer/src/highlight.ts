import type { IDisposable, IMarker, Terminal } from '@xterm/xterm'
import { HIGHLIGHT_HEX, ruleMatcher, type HighlightRule } from '../../shared/features'
import { attachScreenPaint } from './screenPaint'

export interface Match {
  start: number
  end: number
  rule: number
}

/**
 * Matches of `rules` in one line; earlier rules win where matches overlap.
 * Pure, for the tests.
 */
export function findMatches(line: string, rules: Array<RegExp | null>): Match[] {
  const out: Match[] = []
  rules.forEach((re, rule) => {
    if (!re) return
    re.lastIndex = 0
    for (const m of line.matchAll(re)) {
      const start = m.index
      const end = start + m[0].length
      if (end > start && !out.some((o) => start < o.end && end > o.start)) {
        out.push({ start, end, rule })
      }
    }
  })
  return out.sort((a, b) => a.start - b.start)
}

/** Finished lines looked at per frame for rules that notify; a flood is only partly read. */
const MAX_LINES_PER_PASS = 400

/**
 * Paints rule matches in terminal output with decorations (the text itself is
 * untouched, so copy, search and logs are unaffected). Full-screen programs
 * (the alternate screen: vim, htop) are left alone. A finished line that matches
 * a rule with `notify` calls onNotify once.
 */
export function attachHighlighter(
  t: Terminal,
  get: () => { enabled: boolean; rules: HighlightRule[] },
  onNotify: (rule: HighlightRule, line: string) => void
): IDisposable & { markRead(): void } {
  let rules: HighlightRule[] = []
  let compiled: Array<RegExp | null> = []
  const load = (): boolean => {
    const now = get()
    if (rules !== now.rules) {
      rules = now.rules
      compiled = rules.map(ruleMatcher)
    }
    return now.enabled && rules.length > 0
  }

  const paint = attachScreenPaint(
    t,
    (line) => {
      const text = line.translateToString(true)
      if (!text) return []
      return findMatches(text, compiled).map((m) => ({
        x: m.start,
        width: m.end - m.start,
        color: HIGHLIGHT_HEX[rules[m.rule].color]
      }))
    },
    load
  )

  // How far lines were read for notifications. A marker, because line numbers shift
  // with every new line once the scrollback is full.
  let read: IMarker | undefined
  /** Where to go on when that line is gone (Ctrl+L clears the screen and its markers). */
  let resume = 0
  /** `resume` is a line of its own, not the top of a cleared screen. */
  let exact = false
  let queued = false
  const notifyPass = (): void => {
    queued = false
    const buf = t.buffer.active
    if (!load() || buf.type === 'alternate') return
    const cursor = buf.baseY + buf.cursorY
    if (rules.some((r) => r.notify)) {
      const from =
        read && !read.isDisposed ? read.line : exact ? resume : Math.min(resume, buf.baseY)
      // The cursor line may still grow: it is read once the cursor has left it.
      for (let y = Math.max(from, cursor - MAX_LINES_PER_PASS, 0); y < cursor; y++) {
        const text = buf.getLine(y)?.translateToString(true) ?? ''
        if (!text) continue
        const rule = findMatches(text, compiled)
          .map((m) => rules[m.rule])
          .find((r) => r.notify)
        if (rule) onNotify(rule, text.trim())
      }
    }
    // The cursor went back up (a progress display): lines already read stay read.
    if (read && !read.isDisposed && read.line > cursor) return
    mark()
  }
  const mark = (): void => {
    read?.dispose()
    exact = false
    read = t.registerMarker(0)
    read?.onDispose(() => (resume = t.buffer.normal.baseY))
  }
  const sub = t.onWriteParsed(() => {
    if (queued) return
    queued = true
    requestAnimationFrame(notifyPass)
  })
  return {
    /** What is on the screen now is old: only what comes after it is reported. */
    markRead: () => {
      if (t.buffer.active.type === 'normal') return mark()
      // A marker would belong to the full-screen program and go away with it.
      read?.dispose()
      read = undefined
      const b = t.buffer.normal
      resume = b.baseY + b.cursorY
      exact = true
    },
    dispose: () => {
      sub.dispose()
      read?.dispose()
      paint.dispose()
    }
  }
}
