import type { Action } from './actions'
import type { ShellId, ShellInfo } from './types'

/** New-tab actions per terminal type, with shells in order of preference. */
export const SHELL_ACTIONS: Partial<Record<Action, readonly ShellId[]>> = {
  'tab.newPowerShell': ['pwsh', 'powershell'],
  'tab.newWindowsPowerShell': ['powershell'],
  'tab.newCmd': ['cmd'],
  'tab.newGitBash': ['gitbash'],
  'tab.newWsl': ['wsl']
}

/**
 * Exit code of an administrator tab whose UAC prompt was declined: the tab closes
 * and a notice says so (a normal exit code is never negative).
 */
export const ADMIN_DECLINED_EXIT = -1223

/** Open-as-administrator actions (a tab after UAC), shells in order of preference. */
export const ADMIN_ACTIONS: Partial<Record<Action, readonly ShellId[]>> = {
  'tab.adminPowerShell': ['pwsh', 'powershell'],
  'tab.adminCmd': ['cmd']
}

/** The shell an administrator action opens, or null when none can open elevated here. */
export function shellForAdminAction(
  action: Action,
  available: readonly ShellInfo[]
): ShellInfo | null {
  for (const id of ADMIN_ACTIONS[action] ?? []) {
    const s = available.find((x) => x.id === id && x.elevate)
    if (s) return s
  }
  return null
}

/** The installed shell an action opens, or null when it is not a shell action or not installed. */
export function shellForAction(action: Action, available: readonly ShellInfo[]): ShellInfo | null {
  for (const id of SHELL_ACTIONS[action] ?? []) {
    const s = available.find((x) => x.id === id)
    if (s) return s
  }
  return null
}

/**
 * Shortcut shown next to a shell in the menu: the first bound chord of any action
 * that opens exactly this shell on this machine (PowerShell falls back to Windows
 * PowerShell when 7 is missing).
 */
export function chordForShell(
  id: ShellId,
  available: readonly ShellInfo[],
  bindings: Record<string, Action>
): string | null {
  const actions = (Object.keys(SHELL_ACTIONS) as Action[]).filter(
    (a) => shellForAction(a, available)?.id === id
  )
  return Object.keys(bindings).find((c) => actions.includes(bindings[c])) ?? null
}

/** Order of the sections in the terminal menu. */
export const SHELL_GROUPS = [
  'Shells',
  'Windows',
  'Linux (WSL)',
  'Developer',
  'Unix tools',
  'Other shells'
]

/** Shells grouped for a menu, sections in SHELL_GROUPS order. */
export function groupShells<T extends { group?: string }>(
  list: readonly T[]
): Array<[string, T[]]> {
  const out = new Map<string, T[]>()
  for (const g of SHELL_GROUPS) out.set(g, [])
  for (const s of list) {
    const g = s.group ?? 'Other shells'
    if (!out.has(g)) out.set(g, [])
    out.get(g)!.push(s)
  }
  return [...out].filter(([, v]) => v.length > 0)
}

/** A terminal Fuyplex can open once it is installed, and how to install it. */
export interface InstallableShell {
  /** Id the terminal has once installed. */
  id: string
  label: string
  group: string
  about: string
  /** Typed into a PowerShell tab (the user sees it run and can stop it). */
  command: string
}

export const INSTALLABLE_SHELLS: readonly InstallableShell[] = [
  {
    id: 'pwsh',
    label: 'PowerShell 7',
    group: 'Windows',
    about: 'The current, cross-platform PowerShell',
    command: 'winget install --id Microsoft.PowerShell --exact --source winget'
  },
  {
    id: 'wsl',
    label: 'WSL with Ubuntu',
    group: 'Linux (WSL)',
    about: 'A real Linux next to Windows (asks for administrator rights, may need a restart)',
    command: 'wsl --install --distribution Ubuntu'
  },
  {
    id: 'gitbash',
    label: 'Git Bash',
    group: 'Unix tools',
    about: 'Git with bash and the usual Unix commands',
    command: 'winget install --id Git.Git --exact --source winget'
  },
  {
    id: 'msys2',
    label: 'MSYS2',
    group: 'Unix tools',
    about: 'Unix tools and the pacman package manager; GCC and Clang builds for Windows',
    command: 'winget install --id MSYS2.MSYS2 --exact --source winget'
  },
  {
    id: 'cygwin',
    label: 'Cygwin',
    group: 'Unix tools',
    about: 'A large POSIX environment for Windows',
    command: 'winget install --id Cygwin.Cygwin --exact --source winget'
  },
  {
    id: 'nu',
    label: 'Nushell',
    group: 'Other shells',
    about: 'A modern shell that works with structured data',
    command: 'winget install --id Nushell.Nushell --exact --source winget'
  }
]
