import type { IDecoration, IDisposable, IMarker, Terminal } from '@xterm/xterm'
import { HIGHLIGHT_HEX, ruleMatcher, type HighlightRule } from '../../shared/features'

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

/** Lines looked at per pass; a flood of output is only partly painted. */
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
): IDisposable {
  let compiledFor: HighlightRule[] | null = null
  let compiled: Array<RegExp | null> = []
  const lines = new Map<number, { marker: IMarker; decos: IDecoration[] }>()
  const notified = new Set<number>()
  let scanned = 0
  let queued = false

  const clearLine = (y: number): void => {
    const l = lines.get(y)
    if (!l) return
    l.decos.forEach((d) => d.dispose())
    l.marker.dispose()
    lines.delete(y)
  }

  const pass = (): void => {
    queued = false
    const { enabled, rules } = get()
    const buf = t.buffer.active
    if (!enabled || rules.length === 0 || buf.type === 'alternate') return
    if (compiledFor !== rules) {
      compiledFor = rules
      compiled = rules.map(ruleMatcher)
    }
    const cursor = buf.baseY + buf.cursorY
    // The cursor line may still grow: it is looked at again next time.
    const from = Math.max(Math.min(scanned, cursor), cursor - MAX_LINES_PER_PASS)
    for (let y = from; y <= cursor; y++) {
      clearLine(y)
      const text = buf.getLine(y)?.translateToString(true) ?? ''
      if (!text) continue
      const matches = findMatches(text, compiled)
      if (matches.length === 0) continue
      const marker = t.registerMarker(y - cursor)
      if (!marker) continue
      const decos: IDecoration[] = []
      for (const m of matches) {
        const d = t.registerDecoration({
          marker,
          x: m.start,
          width: m.end - m.start,
          foregroundColor: HIGHLIGHT_HEX[rules[m.rule].color],
          layer: 'top'
        })
        if (d) decos.push(d)
      }
      lines.set(y, { marker, decos })
      marker.onDispose(() => lines.delete(y))
      if (y < cursor && !notified.has(y)) {
        const rule = matches.map((m) => rules[m.rule]).find((r) => r.notify)
        if (rule) {
          notified.add(y)
          onNotify(rule, text.trim())
        }
      }
    }
    scanned = cursor
    if (notified.size > 5000) notified.clear()
  }

  const sub = t.onWriteParsed(() => {
    if (queued) return
    queued = true
    requestAnimationFrame(pass)
  })
  const reset = t.onScroll(() => {
    // The buffer was cleared or trimmed: start over from the cursor.
    if (t.buffer.active.length < scanned) scanned = 0
  })
  return {
    dispose: () => {
      sub.dispose()
      reset.dispose()
      for (const y of [...lines.keys()]) clearLine(y)
    }
  }
}
