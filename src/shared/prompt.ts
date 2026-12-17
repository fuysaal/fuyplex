/**
 * The prompt Fuyplex can give local shells. A template mixes text with tokens:
 * {user} {host} {cwd} (full folder, ~ for home) {dir} (last folder) {time} {nl}.
 * Each shell gets the same look in its own prompt language (bash PS1,
 * PowerShell prompt function, cmd PROMPT).
 */

export type PromptStyle = 'shell' | 'macos' | 'linux' | 'minimal' | 'path' | 'custom'
export const PROMPT_STYLES: readonly PromptStyle[] = [
  'shell',
  'macos',
  'linux',
  'minimal',
  'path',
  'custom'
]

export const PROMPT_PRESETS: Record<Exclude<PromptStyle, 'shell' | 'custom'>, string> = {
  macos: '{user}@{host} {dir} % ',
  linux: '{user}@{host}:{cwd}$ ',
  minimal: '{dir} ❯ ',
  path: '{cwd} > '
}

export const PROMPT_LABELS: Record<PromptStyle, string> = {
  shell: "Shell's own prompt (unchanged)",
  macos: 'Classic: user@host folder %',
  linux: 'Linux: user@host:path$',
  minimal: 'Minimal: folder ❯',
  path: 'Path only: path >',
  custom: 'Custom…'
}

export const MAX_PROMPT_TEMPLATE = 200

/** The host as a prompt shows it: the short name (bash \\h, zsh %m), lower-cased; macOS adds ".local". */
export const shortHost = (hostname: string): string => hostname.split('.')[0].toLowerCase()

export type Token = 'user' | 'host' | 'cwd' | 'dir' | 'time' | 'nl'
const TOKENS: readonly Token[] = ['user', 'host', 'cwd', 'dir', 'time', 'nl']
export type Part = { text: string } | { token: Token }

/** Template → parts; unknown {words} stay text. */
export function parseTemplate(t: string): Part[] {
  const out: Part[] = []
  const re = /\{(\w+)\}/g
  let at = 0
  for (let m = re.exec(t); m; m = re.exec(t)) {
    if (!TOKENS.includes(m[1] as Token)) continue
    if (m.index > at) out.push({ text: t.slice(at, m.index) })
    out.push({ token: m[1] as Token })
    at = m.index + m[0].length
  }
  if (at < t.length) out.push({ text: t.slice(at) })
  return out
}

// eslint-disable-next-line no-control-regex
const CONTROL = /[\x00-\x1f\x7f]/

export const isPromptTemplate = (v: unknown): v is string =>
  typeof v === 'string' && v.length <= MAX_PROMPT_TEMPLATE && !CONTROL.test(v)

/** Parts of the prompt for these settings, or null to leave the shell's own. */
export function promptParts(s: {
  promptStyle: PromptStyle
  promptTemplate: string
}): Part[] | null {
  if (s.promptStyle === 'shell') return null
  const t = s.promptStyle === 'custom' ? s.promptTemplate : PROMPT_PRESETS[s.promptStyle]
  return t.trim() === '' ? null : parseTemplate(t)
}

/** ANSI colour per token (macOS/Linux look): names green, folders blue, time dim. */
const COLOUR: Partial<Record<Token, string>> = {
  user: '1;32',
  host: '1;32',
  cwd: '1;34',
  dir: '1;34',
  time: '2'
}

/** Example values for the settings preview. */
export interface PromptSample {
  user: string
  host: string
  cwd: string
  dir: string
  time: string
}

/** Plain-text preview (one string, newlines kept). */
export const previewPrompt = (parts: Part[], sample: PromptSample): string =>
  parts.map((p) => ('text' in p ? p.text : p.token === 'nl' ? '\n' : sample[p.token])).join('')

/** Values fixed when the terminal starts (Windows shells have no cheap \u / \h). */
export interface Fixed {
  user: string
  host: string
}

/**
 * bash PS1. Literal text is escaped so it is never expanded: `\` `$` and
 * backtick are backslash-escaped and `!` (history number) is doubled.
 * `fixed` replaces \u and \h (Git Bash); null keeps them (WSL).
 */
export function bashPS1(parts: Part[], colors: boolean, fixed: Fixed | null): string {
  const lit = (s: string): string => s.replace(/[\\$`]/g, (c) => '\\' + c).replace(/!/g, '!!')
  const code: Record<Token, string> = {
    user: fixed ? lit(fixed.user) : '\\u',
    host: fixed ? lit(fixed.host) : '\\h',
    cwd: '\\w',
    dir: '\\W',
    time: '\\t',
    nl: '\\n'
  }
  return parts
    .map((p) => {
      if ('text' in p) return lit(p.text)
      const c = colors ? COLOUR[p.token] : undefined
      return c ? `\\[\\e[${c}m\\]${code[p.token]}\\[\\e[0m\\]` : code[p.token]
    })
    .join('')
}

/** PowerShell expression (string) for the prompt; `$l` is the current location. */
export function powershellPrompt(parts: Part[], colors: boolean, fixed: Fixed): string {
  const q = (s: string): string => `'${s.replace(/'/g, "''")}'`
  const cwd =
    '$(if ($l.ProviderPath.StartsWith($HOME, [StringComparison]::OrdinalIgnoreCase)) ' +
    "{ '~' + $l.ProviderPath.Substring($HOME.Length) } else { $l.ProviderPath })"
  const code: Record<Token, string> = {
    user: q(fixed.user),
    host: q(fixed.host),
    cwd,
    dir: '$(Split-Path -Leaf $l.ProviderPath)',
    time: '$(Get-Date -Format HH:mm:ss)',
    nl: '"`n"'
  }
  const esc = '[char]27'
  const items = parts.map((p) => {
    if ('text' in p) return q(p.text)
    const c = colors ? COLOUR[p.token] : undefined
    return c ? `${esc} + '[${c}m' + ${code[p.token]} + ${esc} + '[0m'` : code[p.token]
  })
  return items.length === 0 ? "''" : items.map((i) => `(${i})`).join(' + ')
}

/** cmd PROMPT codes; special characters become $ codes so cmd prints them. */
export function cmdPrompt(parts: Part[], colors: boolean, fixed: Fixed): string {
  const special: Record<string, string> = {
    $: '$$',
    '>': '$G',
    '<': '$L',
    '|': '$B',
    '&': '$A',
    '(': '$C',
    ')': '$F',
    '=': '$Q',
    ' ': '$S'
  }
  const lit = (s: string): string => [...s].map((c) => special[c] ?? c).join('')
  const code: Record<Token, string> = {
    user: lit(fixed.user),
    host: lit(fixed.host),
    cwd: '$P',
    // cmd has no "last folder" code: the full path is the closest.
    dir: '$P',
    time: '$T',
    nl: '$_'
  }
  return parts
    .map((p) => {
      if ('text' in p) return lit(p.text)
      const c = colors ? COLOUR[p.token] : undefined
      return c ? `$E[${c}m${code[p.token]}$E[0m` : code[p.token]
    })
    .join('')
}
