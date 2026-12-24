/**
 * Linux and macOS shells: which are installed, the default one, and the
 * start-up integration (folder and exit-code reports) for zsh and fish. bash
 * uses the PROMPT_COMMAND integration shared with Git Bash (pty.ts).
 */
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join as nativeJoin, posix } from 'node:path'
import type { ShellInfo, ShellKind } from '../../shared/types'

interface UnixCandidate {
  id: string
  exe: string
  label: string
  kind?: ShellKind
}

const CANDIDATES: UnixCandidate[] = [
  { id: 'bash', exe: 'bash', label: 'Bash', kind: 'bash' },
  { id: 'zsh', exe: 'zsh', label: 'Zsh', kind: 'zsh' },
  { id: 'fish', exe: 'fish', label: 'Fish', kind: 'fish' },
  { id: 'pwsh', exe: 'pwsh', label: 'PowerShell 7', kind: 'pwsh' },
  { id: 'nu', exe: 'nu', label: 'Nushell' },
  { id: 'sh', exe: 'sh', label: 'sh' }
]

const { basename, join } = posix

const DIRS = ['/bin', '/usr/bin', '/usr/local/bin', '/opt/homebrew/bin']

/** Where `exe` lives: /etc/shells first, then PATH and the usual folders. */
function locate(
  exe: string,
  etcShells: string[],
  env: Record<string, string | undefined>,
  exists: (p: string) => boolean
): string | null {
  const listed = etcShells.find((p) => basename(p) === exe && exists(p))
  if (listed) return listed
  const dirs = [...(env.PATH ?? '').split(':').filter((d) => d.startsWith('/')), ...DIRS]
  for (const d of dirs) {
    const p = join(d, exe)
    if (exists(p)) return p
  }
  return null
}

/** Paths listed in /etc/shells (comments and blanks dropped). */
export function parseEtcShells(text: string): string[] {
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith('/'))
}

/**
 * Installed shells, the login shell ($SHELL) first. On macOS shells start as
 * login shells, as Terminal.app does.
 */
export function detectUnixShells(
  env: Record<string, string | undefined>,
  exists: (p: string) => boolean,
  etcShells: string[],
  platform: NodeJS.Platform
): ShellInfo[] {
  const login = platform === 'darwin'
  const found: ShellInfo[] = []
  for (const c of CANDIDATES) {
    const p = locate(c.exe, etcShells, env, exists)
    if (!p) continue
    const loginArg = login && (c.kind === 'bash' || c.kind === 'zsh' || c.kind === 'fish')
    found.push({
      id: c.id,
      value: p,
      label: c.label,
      group: 'Shells',
      ...(c.kind ? { kind: c.kind } : {}),
      ...(loginArg ? { args: ['-l'] } : {})
    })
  }
  const mine = env.SHELL ? basename(env.SHELL) : ''
  const i = found.findIndex((s) => basename(s.value) === mine)
  if (i > 0) found.unshift(...found.splice(i, 1))
  return found
}

/** The shell a terminal opens when none is chosen: $SHELL, else bash, else sh. */
export function defaultUnixShell(
  env: Record<string, string | undefined>,
  exists: (p: string) => boolean
): string {
  if (env.SHELL && env.SHELL.startsWith('/') && exists(env.SHELL)) return env.SHELL
  for (const p of ['/bin/bash', '/usr/bin/bash', '/bin/zsh', '/bin/sh']) if (exists(p)) return p
  return '/bin/sh'
}

/** zsh: folder (OSC 7) and exit code (OSC 133;D) before each prompt. */
const ZSH_HOOKS = [
  '__fuy_precmd() { local rc=$?; printf "\\e]133;D;%s\\a" "$rc"; printf "\\e]7;file://%s%s\\e\\\\" "${HOST:-}" "$PWD"; ' +
    '[ -z "$__fuy_key" ] || printf "\\e]133;P;fuyplex=%s\\a" "$__fuy_key"; }',
  // Kept by this shell only, not passed on to the programs it starts (also with allexport).
  '__fuy_key=${FUY_PROMPT_KEY:-}; unset FUY_PROMPT_KEY; typeset +x __fuy_key',
  'autoload -Uz add-zsh-hook && add-zsh-hook precmd __fuy_precmd',
  // The prompt is drawn and typing starts here (keeps a line-init widget of the user).
  '__fuy_end() { printf "\\e]133;P;fuyplex=%s;end\\a" "$__fuy_key"; }',
  // The line is accepted, by whatever key.
  '__fuy_run() { printf "\\e]133;P;fuyplex=%s;run\\a" "$__fuy_key"; }',
  '[ -z "$__fuy_key" ] || { autoload -Uz add-zle-hook-widget && add-zle-hook-widget line-init __fuy_end && ' +
    'add-zle-hook-widget line-finish __fuy_run; } 2>/dev/null'
].join('\n')

/** zsh, optional: case-insensitive completion and cd (the bash BASH_NOCASE twin). */
export const ZSH_NOCASE = [
  "zstyle ':completion:*' matcher-list 'm:{a-zA-Z}={A-Za-z}'",
  'cd() { if (( $# == 1 )) && [[ $1 != -* ]]; then setopt localoptions extendedglob nullglob; ' +
    'local -a __m; __m=( (#i)${(b)1}(/) ); (( ${#__m} == 1 )) && set -- "${__m[1]}"; fi; builtin cd "$@"; }'
].join('\n')

/**
 * The start-up files of a ZDOTDIR that loads the user's own files (from
 * FUY_USER_ZDOTDIR, else $HOME) and adds Fuyplex's hooks. .zshrc hands ZDOTDIR
 * back to the user's folder, so .zlogin and later reads use theirs.
 */
export function zshFiles(noCase: boolean): Record<string, string> {
  const user = '"${FUY_USER_ZDOTDIR:-$HOME}"'
  const load = (f: string): string =>
    `__fuy_z=$ZDOTDIR; ZDOTDIR=${user}; [ -r "$ZDOTDIR/${f}" ] && . "$ZDOTDIR/${f}"; ZDOTDIR=$__fuy_z`
  return {
    '.zshenv': load('.zshenv') + '\n',
    '.zprofile': load('.zprofile') + '\n',
    '.zshrc':
      load('.zshrc') +
      '\n' +
      ZSH_HOOKS +
      '\n' +
      (noCase ? ZSH_NOCASE + '\n' : '') +
      `ZDOTDIR=${user}\nunset __fuy_z\n`
  }
}

let zshDirs: { on?: string; off?: string } = {}

/** A private folder (0700, this process only) holding zshFiles; made once per variant. */
export function zshDotDir(noCase: boolean): string {
  const key = noCase ? 'on' : 'off'
  const have = zshDirs[key]
  if (have) return have
  const dir = mkdtempSync(nativeJoin(tmpdir(), 'fuyplex-zsh-'))
  chmodSync(dir, 0o700)
  for (const [name, body] of Object.entries(zshFiles(noCase)))
    writeFileSync(nativeJoin(dir, name), body, { mode: 0o600 })
  zshDirs = { ...zshDirs, [key]: dir }
  process.once('exit', () => rmSync(dir, { recursive: true, force: true }))
  return dir
}

/** fish: the same reports from event handlers ($status is the command's in fish_postexec). */
export const fishInit = (key = ''): string =>
  'function __fuy_exit --on-event fish_postexec; printf "\\e]133;D;%s\\a" $status; end; ' +
  'function __fuy_cwd --on-event fish_prompt; printf "\\e]7;file://%s%s\\e\\\\" (hostname) "$PWD"; ' +
  (key ? `printf "\\e]133;P;fuyplex=${key}\\a"; ` : '') +
  'end' +
  // The user's own prompt, then the mark where typing starts.
  (key
    ? `; function __fuy_run --on-event fish_preexec; printf "\\e]133;P;fuyplex=${key};run\\a"; end` +
      '; functions -q fish_prompt; and functions -c fish_prompt __fuy_prompt; and ' +
      `function fish_prompt; __fuy_prompt; printf "\\e]133;P;fuyplex=${key};end\\a"; end`
    : '')
