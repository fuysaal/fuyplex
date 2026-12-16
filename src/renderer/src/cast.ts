/** asciinema v2 recordings: a JSON header line, then [seconds, kind, data] lines. */

export type CastEvent = [number, 'o' | 'r', string]

export interface Cast {
  width: number
  height: number
  /** Event times with long pauses shortened (see parseCast). */
  events: CastEvent[]
  duration: number
}

/**
 * Parses a recording; pauses longer than `maxIdle` seconds are shortened to it.
 * Input events ("i") and broken lines are skipped; null when the header is bad.
 */
export function parseCast(text: string, maxIdle = Infinity): Cast | null {
  const lines = text.split('\n').filter((l) => l.trim() !== '')
  if (lines.length === 0) return null
  let head: { version?: unknown; width?: unknown; height?: unknown }
  try {
    head = JSON.parse(lines[0]) as typeof head
  } catch {
    return null
  }
  const ok = (n: unknown): n is number => typeof n === 'number' && n >= 1 && n <= 1000
  if (head.version !== 2 || !ok(head.width) || !ok(head.height)) return null
  const events: CastEvent[] = []
  let prev = 0
  let shift = 0
  for (const l of lines.slice(1)) {
    let e: unknown
    try {
      e = JSON.parse(l)
    } catch {
      continue
    }
    if (!Array.isArray(e) || typeof e[0] !== 'number' || typeof e[2] !== 'string') continue
    if (e[1] !== 'o' && e[1] !== 'r') continue
    const gap = e[0] - prev
    if (gap > maxIdle) shift += gap - maxIdle
    prev = e[0]
    events.push([Math.max(0, e[0] - shift), e[1], e[2]])
  }
  return {
    width: head.width,
    height: head.height,
    events,
    duration: events.length ? events[events.length - 1][0] : 0
  }
}
