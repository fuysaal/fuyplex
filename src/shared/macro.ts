/**
 * Macros: a snippet whose lines are steps. A plain line is typed and run
 * (Enter); the others are:
 *
 *   send: text        type text without Enter
 *   wait: text        wait until the output shows text (30 s, or `wait 60: text`)
 *   sleep: 2          pause (seconds, up to 600)
 *   ask: Label        ask for a value; later lines use it as {{Label}}
 *   # comment         ignored
 */

export type MacroStep =
  | { kind: 'line'; text: string }
  | { kind: 'send'; text: string }
  | { kind: 'wait'; text: string; seconds: number }
  | { kind: 'sleep'; seconds: number }
  | { kind: 'ask'; label: string }

export const MAX_STEPS = 200
export const DEFAULT_WAIT = 30

export type ParsedMacro =
  { ok: true; steps: MacroStep[] } | { ok: false; line: number; error: string }

export function parseMacro(src: string): ParsedMacro {
  const steps: MacroStep[] = []
  const asked = new Set<string>()
  const lines = src.replace(/\r\n?/g, '\n').split('\n')
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]
    const t = raw.trim()
    if (t === '' || t.startsWith('#')) continue
    const fail = (error: string): ParsedMacro => ({ ok: false, line: i + 1, error })
    const m = /^(send|wait|sleep|ask)(?:\s+(\d{1,4}))?:\s?(.*)$/i.exec(raw.trimStart())
    if (m) {
      const kind = m[1].toLowerCase()
      const arg = m[3]
      if (kind === 'send') steps.push({ kind: 'send', text: arg })
      else if (kind === 'wait') {
        if (arg.trim() === '') return fail('wait: needs the text to wait for')
        const seconds = m[2] ? Number(m[2]) : DEFAULT_WAIT
        if (seconds < 1 || seconds > 3600) return fail('wait time must be 1-3600 seconds')
        steps.push({ kind: 'wait', text: arg.trim(), seconds })
      } else if (kind === 'sleep') {
        const s = Number(arg.trim())
        if (!/^\d+(\.\d+)?$/.test(arg.trim()) || s <= 0 || s > 600)
          return fail('sleep: needs seconds (0.1-600)')
        steps.push({ kind: 'sleep', seconds: s })
      } else {
        const label = arg.trim()
        if (!/^[\w .-]{1,40}$/.test(label))
          return fail('ask: needs a short label (letters, digits)')
        asked.add(label)
        steps.push({ kind: 'ask', label })
      }
    } else steps.push({ kind: 'line', text: raw })
    for (const v of raw.matchAll(/\{\{([^}]+)\}\}/g))
      if (!asked.has(v[1].trim())) return fail(`{{${v[1]}}} is used before “ask: ${v[1].trim()}”`)
    if (steps.length > MAX_STEPS) return fail(`at most ${MAX_STEPS} steps`)
  }
  if (steps.length === 0) return { ok: false, line: 1, error: 'the macro has no steps' }
  return { ok: true, steps }
}

/** Fills {{Label}} with the answers given so far. */
export const fill = (text: string, answers: Record<string, string>): string =>
  text.replace(/\{\{([^}]+)\}\}/g, (_, k: string) => answers[k.trim()] ?? '')

/** Output text without escape sequences, for wait: matching. */
export function plainOutput(s: string): string {
  return (
    s
      // eslint-disable-next-line no-control-regex
      .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
      // eslint-disable-next-line no-control-regex
      .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
      // eslint-disable-next-line no-control-regex
      .replace(/\x1b[@-Z\\-_]/g, '')
  )
}

export interface MacroIO {
  write(data: string): void
  /** Subscribes to output; returns the unsubscribe. */
  onOutput(cb: (data: string) => void): () => void
  ask(label: string): Promise<string | null>
  sleep(ms: number): Promise<void>
  cancelled(): boolean
}

/**
 * Runs the steps against one terminal. Resolves with 'done', 'cancelled' or
 * an error message (a wait that timed out).
 */
export async function runMacro(steps: MacroStep[], io: MacroIO): Promise<string> {
  const answers: Record<string, string> = {}
  // Output since the last line sent: a wait matches only what came after it.
  let seen = ''
  const off = io.onOutput((d) => {
    seen = (seen + plainOutput(d)).slice(-64 * 1024)
  })
  try {
    for (const s of steps) {
      if (io.cancelled()) return 'cancelled'
      if (s.kind === 'line' || s.kind === 'send') {
        seen = ''
        io.write(fill(s.text, answers) + (s.kind === 'line' ? '\r' : ''))
      } else if (s.kind === 'sleep') await io.sleep(s.seconds * 1000)
      else if (s.kind === 'ask') {
        const v = await io.ask(s.label)
        if (v === null) return 'cancelled'
        answers[s.label] = v
      } else {
        const want = fill(s.text, answers)
        const end = Date.now() + s.seconds * 1000
        while (!seen.includes(want)) {
          if (io.cancelled()) return 'cancelled'
          if (Date.now() > end) return `“${want}” did not appear within ${s.seconds} s`
          await io.sleep(100)
        }
        seen = seen.slice(seen.indexOf(want) + want.length)
      }
    }
    return 'done'
  } finally {
    off()
  }
}
