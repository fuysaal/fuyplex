/**
 * Terminal signals programs send with OSC escape sequences. AI coding agents and
 * build tools use them to say "done" or "needs you" while the window is elsewhere.
 */

export type Osc9 =
  | { kind: 'notify'; body: string }
  /** ConEmu / Windows Terminal "9;<path>": the shell's current folder. */
  | { kind: 'cwd'; path: string }
  | {
      kind: 'progress'
      state: 'none' | 'normal' | 'error' | 'indeterminate' | 'paused'
      value: number | null
    }

const PROGRESS_STATES = ['none', 'normal', 'error', 'indeterminate', 'paused'] as const

/** OSC 9: iTerm2 notification text, or ConEmu "4;state;percent" progress. */
export function parseOsc9(data: string): Osc9 | null {
  const m = /^4;(\d)(?:;(\d+))?$/.exec(data)
  if (m) {
    const state = PROGRESS_STATES[Number(m[1])] ?? 'none'
    const value =
      state === 'normal' || state === 'error' || state === 'paused'
        ? Math.min(100, Number(m[2] ?? 0))
        : null
    return { kind: 'progress', state, value }
  }
  const cwd = /^9;"?([^"]+)"?$/.exec(data)
  if (cwd) return { kind: 'cwd', path: cwd[1] }
  // Other ConEmu sub-commands are not notifications.
  if (data.trim() === '' || /^\d+;/.test(data)) return null
  return { kind: 'notify', body: data }
}

/**
 * OSC 7 "file://host/path" (bash, zsh, fish and prompt themes): the shell's current
 * folder, percent-decoded. Only absolute paths are accepted.
 */
export function parseOsc7(data: string): string | null {
  const m = /^(?:file|kitty-shell-cwd):\/\/[^/]*(\/.*)$/.exec(data)
  if (!m) return null
  let p: string
  try {
    p = decodeURIComponent(m[1])
  } catch {
    return null
  }
  // eslint-disable-next-line no-control-regex
  return p.length > 4096 || /[\x00-\x1f]/.test(p) ? null : p
}

/** OSC 777 (rxvt): "notify;title;body". */
export function parseOsc777(data: string): { title: string; body: string } | null {
  const [kind, title, ...body] = data.split(';')
  if (kind !== 'notify' || !title) return null
  return { title, body: body.join(';') }
}

/** Largest clipboard write accepted from a program (base64 characters). */
const MAX_OSC52 = 1_000_000

/**
 * OSC 52 "selection;base64": text a program (tmux, vim, an agent over SSH) wants
 * on the clipboard. Only writes are honoured; a "?" query to read it is refused.
 */
export function parseOsc52(data: string): string | null {
  const i = data.indexOf(';')
  if (i < 0) return null
  const payload = data.slice(i + 1)
  if (payload === '?' || payload.length > MAX_OSC52 || !/^[A-Za-z0-9+/=\s]*$/.test(payload)) {
    return null
  }
  try {
    const bytes = Uint8Array.from(atob(payload.replace(/\s/g, '')), (c) => c.charCodeAt(0))
    return new TextDecoder().decode(bytes)
  } catch {
    return null
  }
}

/**
 * Commands a paste would run at once: every line break (CR LF, LF or a lone CR,
 * which a terminal sends as Enter) runs the line before it.
 */
export const pasteLines = (s: string): number => (s.match(/\r\n|\r|\n/g) ?? []).length

/**
 * Removes control characters from pasted text, keeping tab and line breaks. A clipboard
 * holding ESC [201~ (or the 8-bit CSI, U+009B) would otherwise end bracketed paste early
 * and run what follows as typed commands.
 */
// eslint-disable-next-line no-control-regex
const PASTE_CONTROLS = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g
export const sanitizePaste = (s: string): string => s.replace(PASTE_CONTROLS, '')
