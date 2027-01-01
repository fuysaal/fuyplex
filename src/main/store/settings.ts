import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { isAiPort } from '../../shared/ai'
import { isCliHostIds } from '../../shared/cli'
import {
  isEditorPath,
  isHighlightRules,
  isNotifySeconds,
  isX11Display
} from '../../shared/features'
import { isCanonicalChord } from '../../shared/actions'
import { isAccent } from '../../shared/accent'
import { isListingColors } from '../../shared/listing'
import { LOG_RETENTIONS, isRetentionDays, type LogRetention } from '../../shared/logs'
import { PROMPT_STYLES, isPromptTemplate, type PromptStyle } from '../../shared/prompt'
import path from 'node:path'
import {
  MAX_SCROLLBACK,
  MIN_SCROLLBACK,
  SSH_AGENT_KINDS,
  type Settings,
  type SshAgentKind
} from '../../shared/types'
import { DEFAULT_SETTINGS } from '../../shared/settingsDefaults'
import { parseJsonSafe, readJsonSafe } from './jsonFile'
import { applyPolicy } from '../policy'

/** A drive folder (C:\\…) on Windows, /… elsewhere. */
const localDir = (v: string): boolean =>
  process.platform === 'win32' ? /^[A-Za-z]:\\/.test(v) : v.startsWith('/')
import { SCHEME_IDS, migrateScheme } from '../../shared/schemes'
import { OLD_DEFAULT_FONT as OLD_DEFAULT_FONT_07 } from '../../shared/fonts'

/** Defaults of earlier versions; files that still hold one get the current default. */
export const OLD_DEFAULT_FONTS: readonly string[] = [
  'Cascadia Mono, Consolas, monospace',
  OLD_DEFAULT_FONT_07
]

export { DEFAULT_SETTINGS }

const isScrollback = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= MIN_SCROLLBACK && v <= MAX_SCROLLBACK
const isBool = (v: unknown): v is boolean => typeof v === 'boolean'

/**
 * Settings added after v1.1: each may be missing (older files and renderers) and then
 * takes its default; a present but invalid value is refused by parseSettingsInput.
 */
const OPTIONAL: { [K in keyof Settings]?: (v: unknown) => boolean } = {
  scrollback: isScrollback,
  colorScheme: (v) => typeof v === 'string' && SCHEME_IDS.includes(v),
  cursorStyle: (v) => v === 'block' || v === 'bar' || v === 'underline',
  cursorBlink: isBool,
  lineHeight: (v) => typeof v === 'number' && v >= 1 && v <= 2,
  letterSpacing: (v) => typeof v === 'number' && Number.isInteger(v) && v >= -2 && v <= 8,
  minimumContrast: (v) => v === 1 || v === 3 || v === 4.5 || v === 7,
  screenReader: isBool,
  copyOnSelect: isBool,
  savedHostCommand: isBool,
  cleanLogin: isBool,
  newTabSameFolder: isBool,
  hostOpenIn: (v) => v === 'tab' || v === 'split',
  pasteWarning: isBool,
  notifications: isBool,
  sessionLogging: isBool,
  promptStyle: (v) => PROMPT_STYLES.includes(v as PromptStyle),
  promptTemplate: isPromptTemplate,
  promptColors: isBool,
  logRetention: (v) => LOG_RETENTIONS.includes(v as LogRetention),
  logRetentionDays: isRetentionDays,
  logChecksums: isBool,
  castRecording: isBool,
  restoreSession: isBool,
  restoreHistory: isBool,
  globalHotkeyEnabled: isBool,
  globalHotkey: (v) => typeof v === 'string' && isCanonicalChord(v) && /(ctrl|alt|meta)\+/.test(v),
  highlightEnabled: isBool,
  highlightRules: isHighlightRules,
  listingColors: isBool,
  listingPalette: isListingColors,
  commandNotify: isBool,
  commandNotifySeconds: isNotifySeconds,
  remoteEditEnabled: isBool,
  sftpFollowTerminal: isBool,
  externalEditor: isEditorPath,
  globalSearchEnabled: isBool,
  containersEnabled: isBool,
  tunnelsEnabled: isBool,
  passwordManagersEnabled: isBool,
  sftpEnabled: isBool,
  snippetsEnabled: isBool,
  cliEnabled: isBool,
  cliHostIds: isCliHostIds,
  cliElevateHostIds: isCliHostIds,
  keyManagerEnabled: isBool,
  workspacesEnabled: isBool,
  x11Display: isX11Display,
  sshAgent: (v) => SSH_AGENT_KINDS.includes(v as SshAgentKind),
  accent: isAccent,
  buttonBarEnabled: isBool,
  projectModeEnabled: isBool,
  scopeWarnings: isBool,
  sshAuditEnabled: isBool,
  autoReconnect: isBool,
  shellTelemetryOff: isBool,
  caseInsensitiveCd: isBool,
  productionGuard: isBool,
  agentConfirmRisky: isBool,
  attentionBadges: isBool,
  sshAuditTips: isBool,
  lockEnabled: isBool,
  lockIdleMinutes: (v) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 480,
  osc52Enabled: isBool,
  latencyIndicator: isBool,
  commandTimeline: isBool,
  titleSearchBox: isBool,
  aiEnabled: isBool,
  aiModel: (v) => typeof v === 'string' && v.length <= 200 && !/[\r\n\0]/.test(v),
  aiPort: isAiPort,
  listenerEnabled: isBool,
  redactLogs: isBool,
  confirmClose: isBool,
  gpuAcceleration: isBool,
  inlineImages: isBool,
  terminalFileTransfer: isBool,
  clickableLinks: isBool,
  errorReports: isBool,
  defaultStartDir: (v) =>
    v === '' || (typeof v === 'string' && localDir(v) && v.length <= 4096 && !v.includes('\0')),
  logDir: (v) =>
    v === null || (typeof v === 'string' && localDir(v) && v.length <= 260 && !v.includes('\0'))
}

function optionalFields(r: Record<string, unknown>, strict: boolean): Partial<Settings> {
  const out: Record<string, unknown> = {}
  // Colour schemes were renamed in 0.2; old ids keep their scheme.
  if (typeof r.colorScheme === 'string') r = { ...r, colorScheme: migrateScheme(r.colorScheme) }
  for (const [k, valid] of Object.entries(OPTIONAL)) {
    if (r[k] === undefined) continue
    if (valid!(r[k])) out[k] = r[k]
    else if (strict) throw new Error('INVALID_ARGS')
  }
  return out as Partial<Settings>
}

/** Cache only validated settings and a content digest, never the raw JSON or policy overlay.
 * File metadata can collide on rapid same-size writes (especially on Windows).
 * Read once per call; reuse validation only when the content is identical.
 */
let last: { file: string; revision: string; settings: Settings } | undefined

export function loadSettings(dir: string): Settings {
  const file = path.join(dir, 'settings.json')
  let contents: string
  try {
    contents = fs.readFileSync(file, 'utf8')
  } catch {
    last = undefined
    return applyPolicy(DEFAULT_SETTINGS)
  }
  const revision = createHash('sha256').update(contents).digest('hex')
  if (last && last.file === file && last.revision === revision)
    return applyPolicy(structuredClone(last.settings))
  last = undefined
  const raw = parseJsonSafe<unknown>(file, contents, null)
  const out: Settings = { ...DEFAULT_SETTINGS }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return applyPolicy(out)
  const r = raw as Record<string, unknown>
  if (typeof r.fontFamily === 'string' && !OLD_DEFAULT_FONTS.includes(r.fontFamily)) {
    out.fontFamily = r.fontFamily
  }
  if (typeof r.fontSize === 'number' && Number.isFinite(r.fontSize)) out.fontSize = r.fontSize
  if (r.theme === 'dark' || r.theme === 'light') out.theme = r.theme
  if (r.shell === null || typeof r.shell === 'string') out.shell = r.shell
  const settings = { ...out, ...optionalFields(r, false) }
  last = { file, revision, settings: structuredClone(settings) }
  return applyPolicy(settings)
}

/** Strict validation for settings coming from the renderer; throws INVALID_ARGS. */
export function parseSettingsInput(p: unknown): Settings {
  if (typeof p !== 'object' || p === null) throw new Error('INVALID_ARGS')
  const r = p as Record<string, unknown>
  const ok =
    typeof r.fontFamily === 'string' &&
    r.fontFamily.trim().length > 0 &&
    r.fontFamily.length <= 200 &&
    typeof r.fontSize === 'number' &&
    Number.isInteger(r.fontSize) &&
    r.fontSize >= 8 &&
    r.fontSize <= 32 &&
    (r.theme === 'dark' || r.theme === 'light') &&
    (r.shell === null ||
      (typeof r.shell === 'string' && r.shell.trim().length > 0 && r.shell.length <= 260))
  if (!ok) throw new Error('INVALID_ARGS')
  return {
    ...DEFAULT_SETTINGS,
    fontFamily: r.fontFamily as string,
    fontSize: r.fontSize as number,
    theme: r.theme as 'dark' | 'light',
    shell: r.shell as string | null,
    ...optionalFields(r, true)
  }
}

export function loadKeybindings(dir: string): Record<string, unknown> {
  const raw = readJsonSafe<unknown>(path.join(dir, 'keybindings.json'), {})
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {}
}
