/**
 * Single source of truth for keyboard actions: ids, labels, groups and default chords.
 * Pure TS (no Node/DOM): used by main-side validation, renderer matching and the settings UI.
 */

export type ActionGroup = 'Tabs' | 'Panes' | 'Terminal' | 'Window' | 'App'

const def = <const I extends string>(
  id: I,
  label: string,
  group: ActionGroup,
  ...defaults: string[]
): { id: I; label: string; group: ActionGroup; defaults: readonly string[] } => ({
  id,
  label,
  group,
  defaults
})

// Spec "Default shortcuts" table order. Ids are persisted in user files: never rename one.
const RAW = [
  def('tab.new', 'New tab', 'Tabs', 'ctrl+t'),
  def('tab.newPowerShell', 'New PowerShell tab', 'Tabs', 'ctrl+shift+p'),
  def('tab.newWindowsPowerShell', 'New Windows PowerShell tab', 'Tabs'),
  def('tab.newCmd', 'New Command Prompt tab', 'Tabs', 'ctrl+shift+m'),
  def('tab.newGitBash', 'New Git Bash tab', 'Tabs', 'ctrl+shift+g'),
  def('tab.newWsl', 'New WSL tab', 'Tabs', 'ctrl+shift+l'),
  def('tab.adminPowerShell', 'Open PowerShell as administrator', 'Tabs'),
  def('tab.adminCmd', 'Open Command Prompt as administrator', 'Tabs'),
  def('pane.splitRight', 'Split right', 'Panes', 'ctrl+shift+arrowright'),
  def('pane.splitDown', 'Split down', 'Panes', 'ctrl+shift+arrowdown'),
  def('pane.focusLeft', 'Focus pane left', 'Panes', 'alt+arrowleft'),
  def('pane.focusUp', 'Focus pane up', 'Panes', 'alt+arrowup'),
  def('pane.focusRight', 'Focus pane right', 'Panes', 'alt+arrowright'),
  def('pane.focusDown', 'Focus pane down', 'Panes', 'alt+arrowdown'),
  def('window.toggleFullscreen', 'Toggle full screen', 'Window', 'alt+enter'),
  def('pane.toggleZoom', 'Toggle pane zoom', 'Panes', 'ctrl+alt+enter'),
  def('tab.goto1', 'Go to tab 1', 'Tabs', 'ctrl+1'),
  def('tab.goto2', 'Go to tab 2', 'Tabs', 'ctrl+2'),
  def('tab.goto3', 'Go to tab 3', 'Tabs', 'ctrl+3'),
  def('tab.goto4', 'Go to tab 4', 'Tabs', 'ctrl+4'),
  def('tab.goto5', 'Go to tab 5', 'Tabs', 'ctrl+5'),
  def('tab.goto6', 'Go to tab 6', 'Tabs', 'ctrl+6'),
  def('tab.goto7', 'Go to tab 7', 'Tabs', 'ctrl+7'),
  def('tab.goto8', 'Go to tab 8', 'Tabs', 'ctrl+8'),
  def('tab.goto9', 'Go to last tab', 'Tabs', 'ctrl+9'),
  def('term.find', 'Find', 'Terminal', 'ctrl+f'),
  def('term.findAll', 'Find in all terminals', 'Terminal', 'ctrl+shift+f'),
  def('term.saveOutput', 'Save output to a file', 'Terminal', 'ctrl+shift+s'),
  def('term.clear', 'Clear screen and scrollback', 'Terminal', 'ctrl+shift+k'),
  def('pane.broadcast', 'Type into all panes of the tab', 'Panes', 'ctrl+shift+b'),
  def('pane.openSftp', 'Open SFTP for this SSH terminal', 'Panes', 'ctrl+shift+o'),
  def('term.copy', 'Copy', 'Terminal', 'ctrl+c', 'ctrl+shift+c'),
  def('term.paste', 'Paste', 'Terminal', 'ctrl+v', 'ctrl+shift+v'),
  def('pane.close', 'Close pane', 'Panes', 'ctrl+w'),
  def('tab.close', 'Close tab', 'Tabs', 'ctrl+shift+w'),
  def('tab.next', 'Next tab', 'Tabs', 'ctrl+tab'),
  def('tab.prev', 'Previous tab', 'Tabs', 'ctrl+shift+tab'),
  def('tab.moveLeft', 'Move tab left', 'Tabs', 'ctrl+shift+pageup'),
  def('tab.moveRight', 'Move tab right', 'Tabs', 'ctrl+shift+pagedown'),
  def('tab.detach', 'Move tab to new window', 'Tabs'),
  def('tab.rename', 'Rename tab', 'Tabs', 'f2'),
  def('pane.resizeLeft', 'Resize pane left', 'Panes', 'ctrl+alt+arrowleft'),
  def('pane.resizeUp', 'Resize pane up', 'Panes', 'ctrl+alt+arrowup'),
  def('pane.resizeRight', 'Resize pane right', 'Panes', 'ctrl+alt+arrowright'),
  def('pane.resizeDown', 'Resize pane down', 'Panes', 'ctrl+alt+arrowdown'),
  def('term.selectAll', 'Select all', 'Terminal', 'ctrl+shift+a'),
  def('term.reset', 'Reset terminal', 'Terminal', 'ctrl+shift+d'),
  def('term.pageUp', 'Scroll page up', 'Terminal', 'shift+pageup'),
  def('term.pageDown', 'Scroll page down', 'Terminal', 'shift+pagedown'),
  def('term.scrollTop', 'Scroll to top', 'Terminal', 'ctrl+home'),
  def('term.scrollBottom', 'Scroll to bottom', 'Terminal', 'ctrl+end'),
  def('term.prevCommand', 'Go to previous command', 'Terminal', 'ctrl+arrowup'),
  def('term.nextCommand', 'Go to next command', 'Terminal', 'ctrl+arrowdown'),
  def('term.selectOutput', 'Select output of the command', 'Terminal', 'ctrl+alt+shift+arrowup'),
  def('palette.open', 'Quick connect', 'App', 'ctrl+k'),
  def('sidebar.toggle', 'Toggle hosts sidebar', 'App', 'ctrl+b'),
  def(
    'zoom.in',
    'Increase font size',
    'Terminal',
    'ctrl+=',
    'ctrl++',
    'ctrl+shift+=',
    'ctrl+shift++'
  ),
  def('zoom.out', 'Decrease font size', 'Terminal', 'ctrl+-'),
  def('zoom.reset', 'Reset font size', 'Terminal', 'ctrl+0'),
  def('host.new', 'New host', 'App', 'ctrl+shift+n'),
  def('logs.open', 'Session logs', 'App', 'ctrl+shift+j'),
  def('listener.open', 'Reverse-shell listener', 'App', 'ctrl+shift+h'),
  def('term.upgradeShell', 'Upgrade caught shell to a full terminal', 'Terminal'),
  def('project.open', 'Project (engagement)', 'App', 'ctrl+shift+u'),
  def('evidence.add', 'Add the selection to the project evidence', 'Terminal', 'ctrl+shift+e'),
  def('evidence.screenshot', 'Screenshot the terminal to the project evidence', 'Terminal'),
  def('timeline.open', 'Command timeline', 'App', 'ctrl+shift+y'),
  def('tunnels.open', 'Tunnels (port forwards)', 'App', 'ctrl+shift+t'),
  def('ai.ask', 'Ask the local AI (command or explanation)', 'Terminal', 'ctrl+shift+i'),
  def('settings.open', 'Settings', 'App', 'ctrl+,', 'ctrl+alt+s'),
  def('settings.openFile', 'Open settings.json', 'App'),
  def('app.lock', 'Lock Fuyplex', 'App', 'ctrl+alt+l'),
  def('help.tour', 'Guided tour', 'App')
] as const

export type Action = (typeof RAW)[number]['id']

export interface ActionDef {
  id: Action
  label: string
  group: ActionGroup
  /** Canonical chords. */
  defaults: readonly string[]
}

export const ACTIONS: readonly ActionDef[] = RAW

const ACTION_IDS = new Set<string>(ACTIONS.map((a) => a.id))

export const isAction = (v: unknown): v is Action => typeof v === 'string' && ACTION_IDS.has(v)

const MODIFIER_ORDER = ['ctrl', 'alt', 'shift', 'meta']
const MODIFIER_KEYS = new Set(['ctrl', 'control', 'alt', 'shift', 'meta'])
const KEY_ALIASES: Readonly<Record<string, string>> = {
  right: 'arrowright',
  left: 'arrowleft',
  up: 'arrowup',
  down: 'arrowdown',
  plus: '+',
  esc: 'escape',
  del: 'delete',
  return: 'enter'
}

/** Canonical form of a user-written chord ("Shift+Ctrl+Right" -> "ctrl+shift+arrowright"). */
export function canonicalizeChord(chord: string): string {
  const lower = chord.trim().toLowerCase()
  if (lower === '+') return '+'
  // The key is the last segment; a trailing '+' is the plus key itself ("ctrl++").
  const keyStart = lower.endsWith('+')
    ? lower.lastIndexOf('+', lower.length - 2)
    : lower.lastIndexOf('+')
  const rawKey = lower.slice(keyStart + 1)
  const mods = new Set(lower.slice(0, Math.max(keyStart, 0)).split('+').filter(Boolean))
  const key = Object.hasOwn(KEY_ALIASES, rawKey) ? KEY_ALIASES[rawKey] : rawKey
  const parts = MODIFIER_ORDER.filter((m) => mods.has(m))
  return [...parts, key].join('+')
}

const MAX_CHORD = 64

const NAMED_KEYS = new Set([
  'arrowleft',
  'arrowup',
  'arrowright',
  'arrowdown',
  'enter',
  'tab',
  'escape',
  'space',
  'backspace',
  'delete',
  'insert',
  'home',
  'end',
  'pageup',
  'pagedown'
])

/** Named keys, F1-F24, or one printable non-space character (letters, digits, punctuation). */
function isKnownKey(key: string): boolean {
  if (NAMED_KEYS.has(key) || /^f([1-9]|1\d|2[0-4])$/.test(key)) return true
  return [...key].length === 1 && /\S/.test(key)
}

/** True for a chord in canonical form whose key is a real, non-modifier key. */
export function isCanonicalChord(chord: string): boolean {
  if (chord.length === 0 || chord.length > MAX_CHORD || canonicalizeChord(chord) !== chord)
    return false
  if (chord === '+') return true
  // A trailing '+' is the plus key only after another '+' ("ctrl++"); "ctrl+" is dead.
  if (chord.endsWith('+') && !chord.endsWith('++')) return false
  const key = chord.endsWith('+') ? '+' : chord.slice(chord.lastIndexOf('+') + 1)
  return !MODIFIER_KEYS.has(key) && isKnownKey(key)
}

export function defaultBindings(): Record<string, Action> {
  const out: Record<string, Action> = {}
  for (const a of ACTIONS) for (const c of a.defaults) out[c] = a.id
  return out
}

const DEFAULTS = defaultBindings()

/** Defaults overlaid with a user diff; unknown actions and non-object input are ignored. */
export function mergeBindings(user: unknown): Record<string, Action> {
  const result = defaultBindings()
  if (typeof user !== 'object' || user === null || Array.isArray(user)) return result
  for (const [rawChord, value] of Object.entries(user)) {
    const chord = canonicalizeChord(rawChord)
    if (!isCanonicalChord(chord)) continue
    if (value === null) delete result[chord]
    else if (isAction(value)) result[chord] = value
  }
  return result
}

/** The diff that turns the defaults into `effective` (null = default chord removed). */
export function diffBindings(effective: Record<string, Action>): Record<string, Action | null> {
  const diff: Record<string, Action | null> = {}
  for (const [chord, action] of Object.entries(DEFAULTS))
    if (effective[chord] !== action) diff[chord] = effective[chord] ?? null
  for (const [chord, action] of Object.entries(effective))
    if (!Object.hasOwn(DEFAULTS, chord)) diff[chord] = action
  return diff
}
