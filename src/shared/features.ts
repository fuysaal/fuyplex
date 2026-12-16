/** Optional features and their settings; each can be switched off in Settings > Features. */

export const HIGHLIGHT_COLORS = ['red', 'yellow', 'green', 'cyan', 'magenta', 'blue'] as const
export type HighlightColor = (typeof HIGHLIGHT_COLORS)[number]

/** Hex per colour, readable on dark and light terminal backgrounds. */
export const HIGHLIGHT_HEX: Record<HighlightColor, string> = {
  red: '#ff5f57',
  yellow: '#ffbd2e',
  green: '#28c840',
  cyan: '#30d5c8',
  magenta: '#d670d6',
  blue: '#4aa3ff'
}

/** A word or pattern painted in terminal output; `notify` also raises a notification. */
export interface HighlightRule {
  pattern: string
  /** `pattern` is a regular expression (else plain text, case-insensitive). */
  regex: boolean
  color: HighlightColor
  notify: boolean
}

export const MAX_HIGHLIGHT_RULES = 50
export const MAX_PATTERN = 200

export const DEFAULT_HIGHLIGHTS: HighlightRule[] = [
  {
    pattern: '\\b(error|failed|failure|fatal|denied|refused)\\b',
    regex: true,
    color: 'red',
    notify: false
  },
  { pattern: '\\b(warn|warning|deprecated)\\b', regex: true, color: 'yellow', notify: false },
  {
    pattern: '\\b(success|succeeded|passed|ok|done)\\b',
    regex: true,
    color: 'green',
    notify: false
  },
  {
    pattern: '\\b(?:\\d{1,3}\\.){3}\\d{1,3}(?::\\d+)?\\b',
    regex: true,
    color: 'cyan',
    notify: false
  }
]

/** Case-insensitive, global matcher of a rule, or null when the regex is invalid. */
export function ruleMatcher(r: HighlightRule): RegExp | null {
  try {
    const src = r.regex ? r.pattern : r.pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const re = new RegExp(src, 'gi')
    // A pattern that matches the empty string ("a*") would mark every position.
    if (re.test('')) return null
    re.lastIndex = 0
    return re
  } catch {
    return null
  }
}

export function isHighlightRule(v: unknown): v is HighlightRule {
  if (typeof v !== 'object' || v === null) return false
  const r = v as Record<string, unknown>
  return (
    typeof r.pattern === 'string' &&
    r.pattern.length > 0 &&
    r.pattern.length <= MAX_PATTERN &&
    typeof r.regex === 'boolean' &&
    HIGHLIGHT_COLORS.includes(r.color as HighlightColor) &&
    typeof r.notify === 'boolean' &&
    ruleMatcher(r as unknown as HighlightRule) !== null
  )
}

export const isHighlightRules = (v: unknown): v is HighlightRule[] =>
  Array.isArray(v) && v.length <= MAX_HIGHLIGHT_RULES && v.every(isHighlightRule)

export const MIN_NOTIFY_SECONDS = 5
export const MAX_NOTIFY_SECONDS = 86_400

export const isNotifySeconds = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= MIN_NOTIFY_SECONDS && v <= MAX_NOTIFY_SECONDS

/**
 * "" = the program Windows opens the file type with; else a full path to an .exe
 * (started directly, never through a command shell).
 */
export const isEditorPath = (v: unknown): v is string =>
  typeof v === 'string' &&
  v.length <= 260 &&
  !v.includes('\0') &&
  // Windows: C:\…\x.exe; Linux / macOS: an absolute path without spaces at the ends.
  (v === '' || /^[A-Za-z]:\\.+\.exe$/i.test(v) || /^\/[^\s].*[^\s]$/.test(v))

/** X server display used for X11 forwarding, e.g. "localhost:0" or "127.0.0.1:0.0". */
export const isX11Display = (v: unknown): v is string =>
  typeof v === 'string' && /^(localhost|127\.0\.0\.1)?:\d{1,2}(\.\d{1,2})?$/.test(v)
