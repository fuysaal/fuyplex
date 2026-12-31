import { readFileSync, statSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { extname, join, win32 } from 'node:path'
import type * as NodePty from 'node-pty'
import type { Session } from './types'
import { createElevatedSession, type ElevatedDeps } from './elevatedPty'
import { localPath } from './localPath'
import { fileExists, pathDirs, requireProgram } from '../programPath'
import { isAbsoluteWinPath } from '../../shared/keyPath'
import { psQuote } from '../../shared/psQuote'
import type { ShellInfo, ShellKind } from '../../shared/types'
import { bashPS1, cmdPrompt, powershellPrompt, type Fixed, type Part } from '../../shared/prompt'
import {
  fishInit,
  defaultUnixShell,
  detectUnixShells,
  parseEtcShells,
  zshDotDir
} from './unixShells'

const IS_WIN = process.platform === 'win32'

const DEFAULT_PATHEXT = '.COM;.EXE;.BAT;.CMD'

/**
 * Loading node-pty loads a platform-native binary. Keep pure shell discovery
 * usable in settings and unit tests even when that binary has not been rebuilt
 * yet (for example immediately after switching Node or Electron versions).
 */
export function loadNodePty(): typeof NodePty {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const lib = require('node-pty') as typeof NodePty
  return IS_WIN ? { ...lib, spawn: (...a) => running.add(endOnce(lib.spawn(...a))) } : lib
}

/** The terminals whose program has not ended yet. */
export class RunningPtys {
  private readonly live = new Set<unknown>()
  private waiting: (() => void)[] = []

  get count(): number {
    return this.live.size
  }

  add<T extends Pick<NodePty.IPty, 'onExit'>>(pty: T): T {
    this.live.add(pty)
    pty.onExit(() => {
      this.live.delete(pty)
      if (this.live.size > 0) return
      for (const done of this.waiting.splice(0)) done()
    })
    return pty
  }

  /** Resolves when every program has ended, at the latest after `limitMs`. */
  ended(limitMs: number): Promise<void> {
    if (this.live.size === 0) return Promise.resolve()
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, limitMs)
      this.waiting.push(() => {
        clearTimeout(timer)
        resolve()
      })
    })
  }
}

/**
 * Windows: node-pty reports the end of a program from its own thread. A report that arrives
 * while the app shuts down crashes it, so quitting waits for `running.ended()` first.
 */
export const running = new RunningPtys()

/**
 * Windows: node-pty frees the console on every kill(), also when it was already freed. A second
 * kill (quitting ends the sessions, then the closed window ends them again) or a resize after
 * it corrupts memory and Fuyplex crashes before its settings and keys are on disk.
 */
export function endOnce<T extends Pick<NodePty.IPty, 'kill' | 'resize'>>(pty: T): T {
  let ended = false
  const kill = pty.kill.bind(pty)
  const resize = pty.resize.bind(pty)
  pty.kill = (signal) => {
    if (ended) return
    ended = true
    kill(signal)
  }
  pty.resize = (...size) => {
    if (!ended) resize(...size)
  }
  return pty
}

/** True when `exe` is on PATH; extensionless names are tried with each PATHEXT extension. */
export function which(
  exe: string,
  env: Record<string, string | undefined> = process.env,
  exists: (p: string) => boolean = fileExists
): boolean {
  // Tests may run under WSL while exercising Windows paths.  Windows PATHs are
  // semicolon-delimited regardless of the host process' path.delimiter.
  const pathValue = env.PATH ?? env.Path ?? ''
  const isWindowsPath = pathValue.includes(';') || /^[A-Za-z]:[\\/]/.test(pathValue)
  const dirs = pathDirs(env, isWindowsPath)
  const exts = extname(exe)
    ? ['']
    : ['', ...(env.PATHEXT || DEFAULT_PATHEXT).split(';').filter(Boolean)]
  return dirs.some((d) => {
    const joinExecutable = /\\/.test(d) ? win32.join : join
    return exts.some((x) => exists(joinExecutable(d, exe + x)))
  })
}

/** Preferred shell is usable: on PATH (extensions aware) or an existing absolute path. */
export function isShellResolvable(preferred: string, whichFn: (exe: string) => boolean): boolean {
  const absolute = IS_WIN ? isAbsoluteWinPath(preferred) : preferred.startsWith('/')
  if (absolute) return fileExists(preferred)
  // A relative path could be found under PATH but executed from the working directory.
  return !/[\\/:]/.test(preferred) && whichFn(preferred)
}

/** Runs a helper (wsl -l, vswhere) and returns its text, or null on failure. */
export type RunFn = (exe: string, args: string[]) => string | null

/** Output as text: wsl.exe writes UTF-16 LE. */
export function decodeOutput(b: Buffer): string {
  const utf16 = b.length > 1 && (b[1] === 0 || (b[0] === 0xff && b[1] === 0xfe))
  return (utf16 ? b.toString('utf16le') : b.toString('utf8')).replace(/^\ufeff/, '')
}

/** Runs a helper without holding up the app; null on failure. */
export type AskFn = (exe: string, args: string[]) => Promise<string | null>

const ask: AskFn = (exe, args) =>
  new Promise((done) => {
    const o = { windowsHide: true, timeout: 4000, maxBuffer: 1024 * 1024, encoding: 'buffer' }
    try {
      execFile(requireProgram(exe), args, o as { encoding: 'buffer' }, (err, out) =>
        done(err ? null : decodeOutput(out))
      )
    } catch {
      done(null)
    }
  })

/**
 * Runs `find` with helpers that take a while: the first pass only notes what it asks for,
 * the second one gets the answers, which were collected side by side.
 */
export async function withAnswers<T>(find: (run: RunFn) => T, askFn: AskFn): Promise<T> {
  const answers = new Map<string, Promise<string | null>>()
  const key = (exe: string, args: string[]): string => JSON.stringify([exe, args])
  const first = find((exe, args) => {
    answers.set(key(exe, args), askFn(exe, args))
    return null
  })
  if (answers.size === 0) return first
  const ready = new Map<string, string | null>()
  await Promise.all([...answers].map(async ([k, v]) => ready.set(k, await v)))
  return find((exe, args) => ready.get(key(exe, args)) ?? null)
}

/** WSL distributions (default first); Docker Desktop's internal ones are left out. */
export function wslDistros(run: RunFn, wsl: string): string[] {
  const out = run(wsl, ['--list', '--quiet'])
  if (!out) return []
  return out
    .split(/\r?\n/)
    .map((l) => l.replace(/\0/g, '').trim())
    .filter((n) => /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(n) && !/^docker-desktop/i.test(n))
    .slice(0, 20)
}

/** Visual Studio installs (path and a short name such as "VS 2022 Community"). */
export function vsInstalls(run: RunFn, vswhere: string): Array<{ path: string; name: string }> {
  const out = run(vswhere, ['-all', '-prerelease', '-products', '*', '-format', 'json', '-utf8'])
  if (!out) return []
  try {
    const list = JSON.parse(out) as Array<Record<string, unknown>>
    return list
      .filter(
        (v) => typeof v.installationPath === 'string' && isAbsoluteWinPath(v.installationPath)
      )
      .slice(0, 4)
      .map((v) => {
        const cat = (v.catalog ?? {}) as Record<string, unknown>
        const year = typeof cat.productLineVersion === 'string' ? cat.productLineVersion : ''
        const ed =
          String(v.productId ?? '')
            .split('.')
            .pop() ?? ''
        const edition = ed === 'BuildTools' ? 'Build Tools' : ed
        return {
          path: v.installationPath as string,
          name: `VS ${year} ${edition}`.replace(/\s+/g, ' ').trim()
        }
      })
  } catch {
    return []
  }
}

type Candidate = ShellInfo & { paths?: readonly string[]; pathsFirst?: boolean }

/**
 * Terminals installed on this PC, in menu order: Windows shells, each WSL
 * distribution, Visual Studio developer shells, Unix environments (Git Bash,
 * MSYS2, Cygwin) and other shells (Nushell, Cmder).
 */
export function detectShells(
  whichFn: (exe: string) => boolean = which,
  env: Record<string, string | undefined> = process.env,
  exists: (file: string) => boolean = fileExists,
  run: RunFn = () => null
): ShellInfo[] {
  const systemRoot = env.SystemRoot ?? env.WINDIR ?? 'C:\\Windows'
  const programFiles = env.ProgramW6432 ?? env.ProgramFiles ?? 'C:\\Program Files'
  const programFilesX86 = env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)'
  const localAppData = env.LOCALAPPDATA
  const sysDrive = env.SystemDrive ?? 'C:'
  const wslExe = win32.join(systemRoot, 'System32', 'wsl.exe')
  const windowsPs = win32.join(
    systemRoot,
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe'
  )
  const cmdExe = win32.join(systemRoot, 'System32', 'cmd.exe')

  const candidates: Candidate[] = [
    {
      id: 'pwsh',
      value: 'pwsh.exe',
      label: 'PowerShell 7',
      group: 'Windows',
      paths: [win32.join(programFiles, 'PowerShell', '7', 'pwsh.exe')]
    },
    {
      id: 'pwsh-preview',
      value: win32.join(programFiles, 'PowerShell', '7-preview', 'pwsh.exe'),
      label: 'PowerShell 7 Preview',
      group: 'Windows',
      kind: 'pwsh',
      pathsFirst: true,
      paths: [win32.join(programFiles, 'PowerShell', '7-preview', 'pwsh.exe')]
    },
    {
      id: 'powershell',
      value: 'powershell.exe',
      label: 'Windows PowerShell',
      group: 'Windows',
      paths: [windowsPs]
    },
    { id: 'cmd', value: 'cmd.exe', label: 'Command Prompt', group: 'Windows', paths: [cmdExe] }
  ]

  // WSL: one entry per distribution; "wsl" (the default one) keeps its shortcut.
  const hasWsl = whichFn('wsl.exe') || exists(wslExe)
  if (hasWsl) {
    const distros = wslDistros(run, exists(wslExe) ? wslExe : 'wsl.exe')
    if (distros.length === 0) {
      candidates.push({
        id: 'wsl',
        value: 'wsl.exe',
        label: 'WSL',
        group: 'Linux (WSL)',
        paths: [wslExe]
      })
    } else {
      distros.forEach((d, i) =>
        candidates.push({
          id: i === 0 ? 'wsl' : `wsl:${d}`,
          value: 'wsl.exe',
          label: d,
          group: 'Linux (WSL)',
          kind: 'wsl',
          args: ['--distribution', d],
          paths: [wslExe]
        })
      )
    }
  }

  // Visual Studio: Developer Command Prompt and Developer PowerShell per install.
  const vswhere = win32.join(programFilesX86, 'Microsoft Visual Studio', 'Installer', 'vswhere.exe')
  if (exists(vswhere)) {
    vsInstalls(run, vswhere).forEach((vs, i) => {
      const tools = win32.join(vs.path, 'Common7', 'Tools')
      const bat = win32.join(tools, 'VsDevCmd.bat')
      const dll = win32.join(tools, 'Microsoft.VisualStudio.DevShell.dll')
      if (exists(dll))
        candidates.push({
          id: `vsdevps:${i}`,
          value: windowsPs,
          label: `Developer PowerShell (${vs.name})`,
          group: 'Developer',
          kind: 'powershell',
          prelude: `Import-Module ${psQuote(dll)}; Enter-VsDevShell -VsInstallPath ${psQuote(vs.path)} -SkipAutomaticLocation | Out-Null`,
          pathsFirst: true,
          paths: [windowsPs]
        })
      if (exists(bat))
        candidates.push({
          id: `vsdevcmd:${i}`,
          value: cmdExe,
          label: `Developer Command Prompt (${vs.name})`,
          group: 'Developer',
          kind: 'cmd',
          args: ['/k', bat],
          pathsFirst: true,
          paths: [cmdExe]
        })
    })
  }

  candidates.push(
    {
      // bash.exe on PATH is often System32's WSL launcher, so a Git install wins.
      id: 'gitbash',
      value: 'bash.exe',
      label: 'Git Bash',
      group: 'Unix tools',
      pathsFirst: true,
      paths: [
        win32.join(programFiles, 'Git', 'bin', 'bash.exe'),
        ...(localAppData ? [win32.join(localAppData, 'Programs', 'Git', 'bin', 'bash.exe')] : [])
      ]
    },
    {
      id: 'msys2',
      value: win32.join(sysDrive + '\\', 'msys64', 'usr', 'bin', 'bash.exe'),
      label: 'MSYS2 (UCRT64)',
      group: 'Unix tools',
      kind: 'bash',
      args: ['--login', '-i'],
      env: { MSYSTEM: 'UCRT64', CHERE_INVOKING: '1' },
      pathsFirst: true,
      paths: [win32.join(sysDrive + '\\', 'msys64', 'usr', 'bin', 'bash.exe')]
    },
    {
      id: 'cygwin',
      value: win32.join(sysDrive + '\\', 'cygwin64', 'bin', 'bash.exe'),
      label: 'Cygwin',
      group: 'Unix tools',
      kind: 'bash',
      args: ['--login', '-i'],
      env: { CHERE_INVOKING: '1' },
      pathsFirst: true,
      paths: [win32.join(sysDrive + '\\', 'cygwin64', 'bin', 'bash.exe')]
    },
    {
      id: 'nu',
      value: 'nu.exe',
      label: 'Nushell',
      group: 'Other shells',
      paths: [
        win32.join(programFiles, 'nu', 'bin', 'nu.exe'),
        ...(localAppData ? [win32.join(localAppData, 'Programs', 'nu', 'bin', 'nu.exe')] : [])
      ]
    }
  )
  const cmder = env.CMDER_ROOT && isAbsoluteWinPath(env.CMDER_ROOT) ? env.CMDER_ROOT : null
  if (cmder && exists(win32.join(cmder, 'vendor', 'init.bat')))
    candidates.push({
      id: 'cmder',
      value: cmdExe,
      label: 'Cmder',
      group: 'Other shells',
      kind: 'other',
      args: ['/k', win32.join(cmder, 'vendor', 'init.bat')],
      pathsFirst: true,
      paths: [cmdExe]
    })

  const found = candidates.flatMap(({ paths = [], pathsFirst = false, ...shell }) => {
    const absolute = (): string | undefined => paths.find(exists)
    if (pathsFirst) {
      const p = absolute()
      if (p) return [{ ...shell, value: p }]
      if (shell.args || shell.kind) return []
    }
    if (whichFn(shell.value)) return [shell]
    const p = pathsFirst ? undefined : absolute()
    return p ? [{ ...shell, value: p }] : []
  })
  // The same program twice only when it starts differently (distributions, VS shells).
  return found.filter(
    (shell, index) =>
      found.findIndex(
        (o) =>
          o.value.toLowerCase() === shell.value.toLowerCase() &&
          JSON.stringify([o.args, o.prelude]) === JSON.stringify([shell.args, shell.prelude])
      ) === index
  )
}

/**
 * A list that is slow to make. After `ttl` ms the old one is still given at once while a new
 * one is made; `fresh` waits for a list made no earlier than now.
 */
export function remembered<T>(
  make: () => Promise<T>,
  ttl: number,
  now: () => number = Date.now
): (fresh?: boolean) => Promise<T> {
  let last: { at: number; value: T } | null = null
  let making: Promise<T> | null = null
  let started = 0
  let kept = 0
  const renew = (): Promise<T> => {
    const turn = ++started
    const mine = make()
      .then((value) => {
        // One that started earlier but took longer must not replace a newer list.
        if (turn > kept) {
          kept = turn
          last = { at: now(), value }
        }
        return value
      })
      .finally(() => {
        if (making === mine) making = null
      })
    making = mine
    return mine
  }
  return async (fresh = false) => {
    if (fresh) return renew()
    if (!last) return making ?? renew()
    if (now() - last.at >= ttl && !making) renew().catch(() => {})
    return last.value
  }
}

function etcShells(): string[] {
  try {
    return parseEtcShells(readFileSync('/etc/shells', 'utf8'))
  } catch {
    return []
  }
}

/** A shell setting that can start: a detected terminal id, a program on PATH or a full path. */
export function isKnownShell(v: string, shells: readonly ShellInfo[]): boolean {
  return shells.some((s) => s.id === v) || isShellResolvable(v, which)
}

/** A shell named by an imported file: only one found on this PC, never a program path from the file. */
export function isImportableShell(
  v: string,
  current: string | null,
  shells: readonly ShellInfo[]
): boolean {
  return v === current || shells.some((s) => s.id === v || s.value === v)
}

/** Probe once per file during the two passes. A refresh must see new installations. */
export function scanWindowsShells(
  env: Record<string, string | undefined>,
  probe: (file: string) => boolean,
  query: AskFn
): Promise<ShellInfo[]> {
  const files = new Map<string, boolean>()
  const exists = (file: string): boolean => {
    const known = files.get(file)
    if (known !== undefined) return known
    const found = probe(file)
    files.set(file, found)
    return found
  }
  const onPath = (name: string): boolean => which(name, env, exists)
  return withAnswers((run) => detectShells(onPath, env, exists, run), query)
}

/** detectShells with the real helpers; remembered for 30 s (wsl -l can take a second). */
export const installedShells = remembered(
  async () =>
    IS_WIN
      ? scanWindowsShells(process.env, fileExists, ask)
      : detectUnixShells(process.env, fileExists, etcShells(), process.platform),
  30_000
)

/** The detected terminal `id`; looked for again when it is not in the remembered list. */
export async function findShell(id: string): Promise<ShellInfo | undefined> {
  const has = (s: ShellInfo): boolean => s.id === id
  return (await installedShells()).find(has) ?? (await installedShells(true)).find(has)
}

/**
 * Shell priority order:
 * 1. User-preferred path (if given and resolvable)
 * 2. pwsh.exe, then Windows PowerShell
 * 3. Windows PowerShell remains the compatibility fallback; other discovered
 *    shells are intentionally selected explicitly by the user.
 */
export function resolveShell(preferred: string | null, whichFn: (exe: string) => boolean): string {
  if (preferred && isShellResolvable(preferred, whichFn)) return preferred
  if (!IS_WIN) return defaultUnixShell(process.env, fileExists)

  // Keep the original PowerShell default for existing users.
  if (whichFn('pwsh.exe')) return 'pwsh.exe'
  return 'powershell.exe'
}

function shellKind(shell: string): ShellKind {
  const parts = shell.toLowerCase().split(/[\\/]/)
  const exe = parts.pop()!
  if (exe === 'pwsh.exe' || exe === 'pwsh') return 'pwsh'
  if (exe === 'powershell.exe') return 'powershell'
  if (exe === 'cmd.exe') return 'cmd'
  if (exe === 'wsl.exe') return 'wsl'
  // Git for Windows' bash (not WSL's bash.exe in System32).
  if (exe === 'bash.exe' && parts.includes('git')) return 'gitbash'
  if (exe === 'bash') return 'bash'
  if (exe === 'zsh') return 'zsh'
  if (exe === 'fish') return 'fish'
  return 'other'
}

/**
 * Tells the terminal that this prompt is the shell's own, with the key only that shell was
 * given: anything else a prompt reports can be printed by a server too (see HomePrompt).
 */
const ownPrompt = (key: string): string => `]133;P;fuyplex=${key}`
/** After the last character of the prompt, where typing starts; also when it is drawn again. */
const ownPromptEnd = (key: string): string => `${ownPrompt(key)};end`
/** The shell runs a line now (zsh, bash and fish; however the line was accepted). */
const ownPromptRun = (key: string): string => `${ownPrompt(key)};run`

/**
 * PowerShell prompt wrapper: reports the current folder (OSC 9;9, as Windows
 * Terminal does) before the user's own prompt, so a split opens in the same place.
 */
/** PowerShell: the folder report (OSC 9;9) for location `$l`. */
const PS_REPORT =
  "$o = ''; if ($l.Provider.Name -eq 'FileSystem') " +
  "{ $o = [char]27 + ']9;9;\"' + $l.ProviderPath + '\"' + [char]27 + '\\' }; "

/**
 * PowerShell prompt: the folder report, then `own` (an expression) or, by
 * default, the user's own prompt function.
 */
const psPrompt = (own: string | null, key?: string): string =>
  (own === null ? '$global:__fuyplexPrompt = $function:prompt; ' : '') +
  // $? first: any statement before it would reset it. OSC 133;D;<code> ends the command.
  'function global:prompt { $ec = if ($?) { 0 } elseif ($LASTEXITCODE) { $LASTEXITCODE } else { 1 }; ' +
  '$l = $executionContext.SessionState.Path.CurrentLocation; ' +
  PS_REPORT +
  "$o = [char]27 + ']133;D;' + $ec + [char]7 + $o; " +
  (key ? `$o += [char]27 + '${ownPrompt(key)}' + [char]7; ` : '') +
  (own === null
    ? "$o + $(if ($global:__fuyplexPrompt) { & $global:__fuyplexPrompt } else { 'PS ' + $l + '> ' })"
    : `$o + ${own}`) +
  (key ? ` + [char]27 + '${ownPromptEnd(key)}' + [char]7 }` : ' }')

/**
 * PowerShell 7 paints directories as a blue block by default; macOS `ls` shows
 * them as bold blue text, so the stock value is swapped (a value set in the
 * user's profile is left alone).
 */
const PS_DIR_COLOUR =
  'if ($PSStyle -and $PSStyle.FileInfo.Directory -eq "`e[44;1m") ' +
  '{ $PSStyle.FileInfo.Directory = "`e[1;34m" }'

/**
 * With Fuyplex's own file-list colours on (Settings > Appearance), PowerShell 7's stock
 * colours step aside so the chosen palette shows; values from the user's profile stay.
 */
const PS_PLAIN_FILES =
  'if ($PSStyle) { $f = $PSStyle.FileInfo; ' +
  'if ($f.Directory -eq "`e[44;1m") { $f.Directory = "" }; ' +
  'if ($f.SymbolicLink -eq "`e[36;1m") { $f.SymbolicLink = "" }; ' +
  'if ($f.Executable -eq "`e[32;1m") { $f.Executable = "" } }'

/** bash: OSC 7 with $PWD on every prompt (printf is a builtin: no process per prompt). */
const BASH_CWD =
  'printf "\\e]133;D;%s\\a" "$__fuy_rc"; printf "\\e]7;file://%s%s\\e\\\\" "${HOSTNAME:-}" "$PWD"'
/**
 * bash: the key (see ownPrompt), kept from the programs the shell starts. PS1 only names the
 * variable with the end mark, because some people export PS1. Prompt programs (starship) write
 * PS1 after this, so the mark is added once more at the end of PROMPT_COMMAND: only when other
 * steps follow this one, and not with a DEBUG trap (the way to time commands before bash 4.4),
 * which would take that step for a command of the user. There a split does not guess.
 * A function does not see the trap (starship runs this text in one), and bash-preexec sets it
 * after the first prompt: the step looks again on its first run and takes itself out.
 */
const BASH_KEY =
  '; export -n FUY_PROMPT_KEY; [ -z "${FUY_PROMPT_KEY-}" ] || { ' +
  `printf "\\e${ownPrompt('%s')}\\a" "$FUY_PROMPT_KEY"; ` +
  `printf -v __fuy_end "\\e${ownPromptEnd('%s')}\\a" "$FUY_PROMPT_KEY"; ` +
  `printf -v __fuy_run "\\e${ownPromptRun('%s')}\\a" "$FUY_PROMPT_KEY"; ` +
  'export -n __fuy_end __fuy_run; ' +
  '[ -n "${__fuy_tail-}" ] || { ' +
  '__fuy_ps() { shopt -q promptvars || return 0; ' +
  `case $PS1 in *__fuy_end*) ;; *) PS1=$PS1'\\[\${__fuy_end-}\\]';; esac; ` +
  `case \${PS0-} in *__fuy_run*) ;; *) PS0=\${PS0-}'\${__fuy_run-}';; esac; }; ` +
  // A bash started from this one may get PROMPT_COMMAND, but neither the key nor __fuy_ps.
  // (${#PROMPT_COMMAND[@]} is an error under `set -u` when it came as a plain variable.)
  `__fuy_t='[ -z "\${__fuy_end-}" ] || { [ "\${__fuy_tail-}" != 1 ] || ` +
  `{ __fuy_tail=2; [ -z "$(trap -p DEBUG)" ] || __fuy_off; }; __fuy_ps; :; }'; ` +
  // Emptied in place: bash is walking the array (or a copy of the text) at that moment.
  '__fuy_off() { local i; if [ -n "${PROMPT_COMMAND[1]+x}" ]; then ' +
  'for i in "${!PROMPT_COMMAND[@]}"; do ' +
  'PROMPT_COMMAND[i]=${PROMPT_COMMAND[i]/"$__fuy_t"/}; done; ' +
  'else PROMPT_COMMAND=${PROMPT_COMMAND/"$__fuy_t"/}; fi; }; ' +
  // This text ends with "__fuy_ps; }"; the fork of $(trap) runs at most once per shell.
  'if [ -n "${PROMPT_COMMAND[1]+x}" ] || [[ ${PROMPT_COMMAND-} != *"__fuy_ps; }" ]]; then __fuy_tail=1; ' +
  'if [ "${BASH_VERSINFO[0]}${BASH_VERSINFO[1]}" -lt 44 ] || [ -n "$(trap -p DEBUG)" ]; then :; ' +
  'elif [ -n "${PROMPT_COMMAND[1]+x}" ]; then PROMPT_COMMAND+=("$__fuy_t"); ' +
  "else PROMPT_COMMAND=${PROMPT_COMMAND-}$'\\n'$__fuy_t; fi; fi; }; __fuy_ps; }"
/** Saved first: any command before the report (even PS1=…) would reset $?. */
const BASH_RC = '__fuy_rc=$?; '

/**
 * bash, once per shell: Tab completes regardless of case, and `cd desktop`
 * goes to Desktop (its name as stored on disk, also on Windows drives that
 * would accept the wrong case) when exactly one folder matches. With several
 * matches (Docs and docs) the name is taken as typed.
 */
export const BASH_NOCASE =
  '[ -n "${__fuy_ci-}" ] || { __fuy_ci=1; ' +
  'bind "set completion-ignore-case on" 2>/dev/null; ' +
  '__fuy_cifind() ( shopt -s nocaseglob nullglob; IFS=; p=; s=$1; ' +
  'while [ -n "$s" ]; do c=${s:0:1}; s=${s:1}; ' +
  // Every character becomes a one-letter class; names with glob characters are left alone.
  'case $c in /) p+=/;; .) p+=.;; "]"|"["|"!"|"^"|"\\\\"|"*"|"?") exit 1;; *) p+="[$c]";; esac; done; ' +
  'm=( $p/ ); [ ${#m[@]} -eq 1 ] && [ -d "${m[0]}" ] || exit 1; printf %s "${m[0]%/}" ); ' +
  'cd() { if [ $# -eq 1 ] && [ "${1#-}" = "$1" ]; then ' +
  'local __m; __m=$(__fuy_cifind "$1") && set -- "$__m"; fi; builtin cd "$@"; }; }; '

/**
 * In plain sight rather than -EncodedCommand, which security software distrusts.
 * node-pty quotes each argument, so the script arrives as one piece.
 */
const startup = (script: string): string[] => ['-NoExit', '-Command', script]

/** A prompt Fuyplex draws instead of the shell's own (Settings > Prompt). */
export interface PromptSpec {
  parts: Part[]
  colors: boolean
  /** User and host shown by Windows shells (lower-cased host, macOS style). */
  fixed: Fixed
}

/** Start-up arguments and extra environment per shell (folder reporting, prompt, colours). */
export function shellIntegration(
  shell: string,
  env: Record<string, string | undefined> = process.env,
  prompt: PromptSpec | null = null,
  profile: {
    kind?: ShellKind
    prelude?: string
    noCase?: boolean
    fileColours?: boolean
    key?: string
  } = {}
): { args: string[]; env: Record<string, string> } {
  const kind = profile.kind ?? shellKind(shell)
  const pre = profile.prelude ? `${profile.prelude}; ` : ''
  /** bash: set PS1 on every prompt (wins over ~/.bashrc), then report the folder. */
  const nocase = profile.noCase ? BASH_NOCASE : ''
  const key = profile.key
  const report = BASH_CWD + (key ? BASH_KEY : '')
  const keyEnv: Record<string, string> = key ? { FUY_PROMPT_KEY: key } : {}
  const bash = (fixed: Fixed | null): string =>
    BASH_RC +
    nocase +
    (prompt
      ? `PS1='${bashPS1(prompt.parts, prompt.colors, fixed).replace(/'/g, "'\\''")}'; ${report}`
      : report)
  const ps = prompt
    ? psPrompt(powershellPrompt(prompt.parts, prompt.colors, prompt.fixed), key)
    : psPrompt(null, key)
  switch (kind) {
    case 'pwsh':
      return {
        args: startup(`${pre}${profile.fileColours ? PS_PLAIN_FILES : PS_DIR_COLOUR}; ${ps}`),
        env: {}
      }
    case 'powershell':
      return { args: startup(pre + ps), env: {} }
    case 'cmd': {
      // $e]9;9;$p$e\ is the folder report; the rest is Fuyplex's or the user's prompt.
      const own = prompt
        ? cmdPrompt(prompt.parts, prompt.colors, prompt.fixed)
        : env.PROMPT || '$p$g'
      // ;echo: a script with echo on shows the prompt before each of its commands. Last, so
      // that anything on a further line is a command and not the user's prompt.
      const mine = key ? `$e${ownPrompt(key)};echo$e\\` : ''
      return { args: [], env: { PROMPT: '$e]9;9;$p$e\\' + own + mine } }
    }
    case 'gitbash':
      return {
        args: ['--login', '-i'],
        env: { PROMPT_COMMAND: bash(prompt?.fixed ?? null), ...keyEnv }
      }
    case 'bash':
      // MSYS2, Cygwin: their own --login -i comes with the profile.
      return { args: [], env: { PROMPT_COMMAND: bash(prompt?.fixed ?? null), ...keyEnv } }
    case 'zsh':
      // A private ZDOTDIR loads the user's own files, then adds the reports (unixShells.ts).
      return {
        args: [],
        env: {
          ZDOTDIR: zshDotDir(profile.noCase === true),
          ...keyEnv,
          ...(env.ZDOTDIR ? { FUY_USER_ZDOTDIR: env.ZDOTDIR } : {})
        }
      }
    case 'fish':
      return { args: ['--init-command', fishInit(key)], env: {} }
    case 'wsl': {
      // WSLENV carries the variables into the Linux side; \u and \h are Linux's own.
      const own = { PROMPT_COMMAND: bash(null), ...keyEnv }
      const list = (env.WSLENV ?? '').split(':').filter((v) => v && !(v in own))
      return {
        args: [],
        env: { ...own, WSLENV: [...list, ...Object.keys(own)].join(':') }
      }
    }
    default:
      return { args: [], env: {} }
  }
}

const MAX_CWD = 4096

/**
 * Where a new terminal of `shell` starts, from a folder another pane reported.
 * WSL takes a Linux path (`--cd`); Git Bash reports /c/Users/… and prompt themes
 * /C:/Users/…, both turned into C:\Users\…. Anything unusable starts at home.
 */
export function startDir(
  shell: string,
  raw: string | undefined,
  isDir: (p: string) => boolean,
  kind: ShellKind = shellKind(shell),
  win: boolean = IS_WIN
): { cwd?: string; args: string[] } {
  // eslint-disable-next-line no-control-regex
  if (!raw || raw.length > MAX_CWD || /[\x00-\x1f]/.test(raw)) return { args: [] }
  // Linux and macOS: a plain absolute folder.
  if (!win) return raw.startsWith('/') && isDir(raw) ? { cwd: raw, args: [] } : { args: [] }
  if (kind === 'wsl') {
    // An argument on the Windows command line: no quotes, to be safe.
    return raw.startsWith('/') && !raw.includes('"') ? { args: ['--cd', raw] } : { args: [] }
  }
  let p = raw
  const drive = /^\/([A-Za-z])(?::)?(\/.*)?$/.exec(p)
  if (drive) p = `${drive[1].toUpperCase()}:${drive[2] ?? '/'}`
  p = p.replace(/\//g, '\\')
  // Drive paths only: UNC paths would open SMB connections.
  if (!/^[A-Za-z]:\\/.test(p)) return { args: [] }
  return isDir(p) ? { cwd: p, args: [] } : { args: [] }
}

/**
 * Documented opt-outs for programs that call home from a terminal: PowerShell 7
 * telemetry and its update check, the .NET SDK, and CLI tools that honour the
 * DO_NOT_TRACK convention. Measured: pwsh 7 connects to Azure on start without them.
 */
export const NO_TELEMETRY_ENV: Readonly<Record<string, string>> = {
  POWERSHELL_TELEMETRY_OPTOUT: '1',
  POWERSHELL_UPDATECHECK: 'Off',
  DOTNET_CLI_TELEMETRY_OPTOUT: '1',
  DO_NOT_TRACK: '1'
}

export function createPtySession(opts: {
  shell: string
  /** A detected terminal type: its arguments, environment and integration. */
  profile?: Pick<ShellInfo, 'args' | 'env' | 'kind' | 'prelude'>
  cols: number
  rows: number
  /** Folder reported by another pane (see startDir). */
  startIn?: string
  /** Fuyplex's prompt instead of the shell's own. */
  prompt?: PromptSpec | null
  /** Add NO_TELEMETRY_ENV (Settings > General). */
  noTelemetry?: boolean
  /** bash: case-insensitive Tab and cd (Settings > General). */
  noCase?: boolean
  /** Shown by the shell with each of its prompts (letters and digits). */
  key?: string
  /** Fuyplex colours file lists itself (Settings > Appearance). */
  fileColours?: boolean
  /** Run as administrator through the admin broker (Windows; see elevatedPty.ts). */
  admin?: ElevatedDeps
  /** The terminal already shows text: go on below it instead of clearing the screen. */
  below?: boolean
}): Session {
  const prof = opts.profile ?? {}
  const integ = shellIntegration(opts.shell, process.env, opts.prompt ?? null, {
    ...prof,
    noCase: opts.noCase,
    fileColours: opts.fileColours,
    key: opts.key
  })
  const kind = prof.kind ?? shellKind(opts.shell)
  const start = startDir(
    opts.shell,
    opts.startIn,
    (p) => {
      try {
        return statSync(p).isDirectory()
      } catch {
        return false
      }
    },
    kind
  )
  // cmd /k runs a batch file: Fuyplex's own arguments would end up in it.
  const args =
    kind === 'cmd' && prof.args
      ? [...prof.args, ...start.args]
      : [...(prof.args ?? []), ...integ.args, ...start.args]
  const cwd = start.cwd ?? homedir()
  const env = {
    ...process.env,
    ...(opts.noTelemetry ? NO_TELEMETRY_ENV : {}),
    ...prof.env,
    ...integ.env,
    TERM: 'xterm-256color'
  } as Record<string, string>
  const fileOf = (p: string, from: string | null): Promise<string | null> =>
    localPath(p, from, { kind, wslArgs: kind === 'wsl' ? prof.args : undefined })
  if (opts.admin) {
    // The same shell, arguments and integration, started by the elevated helper.
    const clean = Object.fromEntries(
      Object.entries(env).filter((e): e is [string, string] => typeof e[1] === 'string')
    )
    const session = createElevatedSession(
      { file: opts.shell, args, cwd, env: clean, cols: opts.cols, rows: opts.rows },
      opts.admin
    )
    return Object.assign(session, { fileOf })
  }
  const pty = loadNodePty().spawn(requireProgram(opts.shell), args, {
    name: 'xterm-256color',
    cols: opts.cols,
    rows: opts.rows,
    cwd,
    env,
    ...(IS_WIN && opts.below ? { conptyInheritCursor: true } : {})
  })
  return {
    write: (d) => {
      try {
        pty.write(d)
      } catch {
        /* pty already gone */
      }
    },
    resize: (c, r) => {
      try {
        pty.resize(c, r)
      } catch {
        /* pty already gone */
      }
    },
    close: () => {
      try {
        pty.kill()
      } catch {
        /* already exited */
      }
    },
    pause: () => {
      try {
        pty.pause()
      } catch {
        /* pty already gone */
      }
    },
    resume: () => {
      try {
        pty.resume()
      } catch {
        /* pty already gone */
      }
    },
    onData: (cb) => {
      pty.onData(cb)
    },
    onExit: (cb) => {
      pty.onExit((e) => cb(e.exitCode))
    },
    fileOf
  }
}
