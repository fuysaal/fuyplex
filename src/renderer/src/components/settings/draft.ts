import { isPromptTemplate } from '../../../../shared/prompt'
import {
  MAX_NOTIFY_SECONDS,
  MIN_NOTIFY_SECONDS,
  isEditorPath,
  isHighlightRules,
  isNotifySeconds,
  isX11Display
} from '../../../../shared/features'
import { MAX_RETENTION_DAYS, MIN_RETENTION_DAYS, isRetentionDays } from '../../../../shared/logs'
import { MAX_SCROLLBACK, MIN_SCROLLBACK, type Settings } from '../../../../shared/types'
import { isWindowsUi } from '../../platform'

/** Fields edited as text; the rest of Settings is edited as-is. */
type Typed =
  'fontFamily' | 'fontSize' | 'shell' | 'scrollback' | 'lineHeight' | 'letterSpacing' | 'logDir'

/** Editable form of Settings shared by the settings panes. */
export interface Draft extends Omit<Settings, Typed> {
  font: string
  size: string
  shell: string
  scrollback: string
  lineHeight: string
  letterSpacing: string
  logDir: string
}

export const toDraft = (s: Settings): Draft => {
  const { fontFamily, fontSize, shell, scrollback, lineHeight, letterSpacing, logDir, ...rest } = s
  return {
    ...rest,
    font: fontFamily,
    size: String(fontSize),
    shell: shell ?? '',
    scrollback: String(scrollback),
    lineHeight: String(lineHeight),
    letterSpacing: String(letterSpacing),
    logDir: logDir ?? ''
  }
}

export function validateDraft(d: Draft): string | null {
  if (d.font.trim() === '' || d.font.length > 200) return 'Font must be 1-200 characters'
  if (!/^\d+$/.test(d.size) || Number(d.size) < 8 || Number(d.size) > 32)
    return 'Font size must be 8-32'
  if (d.shell.trim().length > 260) return 'Shell path is too long'
  const sb = Number(d.scrollback)
  if (!/^\d+$/.test(d.scrollback) || sb < MIN_SCROLLBACK || sb > MAX_SCROLLBACK)
    return `Scrollback must be ${MIN_SCROLLBACK.toLocaleString('en')}-${MAX_SCROLLBACK.toLocaleString('en')} lines`
  const lh = Number(d.lineHeight)
  if (!/^\d+(\.\d+)?$/.test(d.lineHeight) || lh < 1 || lh > 2) return 'Line height must be 1.0-2.0'
  const ls = Number(d.letterSpacing)
  if (!/^-?\d+$/.test(d.letterSpacing) || ls < -2 || ls > 8) return 'Letter spacing must be -2 to 8'
  // Windows: C:\…; Linux and macOS: /…
  const windows = isWindowsUi()
  const full = (p: string): boolean => (windows ? /^[A-Za-z]:\\/.test(p) : p.startsWith('/'))
  const dir = d.logDir.trim()
  if (dir !== '' && !full(dir))
    return `Log folder must be a full path such as ${windows ? 'D:\\logs' : '/home/you/logs'}`
  const sdir = d.defaultStartDir.trim()
  if (sdir !== '' && !full(sdir))
    return `Start folder must be a full path such as ${windows ? 'C:\\work' : '/home/you/work'}`
  if (d.commandNotify && !isNotifySeconds(d.commandNotifySeconds))
    return `Long command time must be ${MIN_NOTIFY_SECONDS}-${MAX_NOTIFY_SECONDS} seconds`
  if (d.highlightEnabled && !isHighlightRules(d.highlightRules))
    return 'A highlight rule is empty or not a valid regular expression (it may also match nothing)'
  if (!isX11Display(d.x11Display)) return 'X server must look like localhost:0'
  if (!isEditorPath(d.externalEditor)) return 'Editor must be a full path to a program'
  if (d.logRetention === 'custom' && !isRetentionDays(d.logRetentionDays))
    return `Days to keep logs must be ${MIN_RETENTION_DAYS}-${MAX_RETENTION_DAYS}`
  if (d.promptStyle === 'custom' && !isPromptTemplate(d.promptTemplate))
    return 'Prompt template must be one line of at most 200 characters'
  if (d.promptStyle === 'custom' && d.promptTemplate.trim() === '')
    return 'Prompt template is empty'
  return null
}

export const toSettings = (d: Draft): Settings => {
  const { font, size, shell, scrollback, lineHeight, letterSpacing, logDir, ...rest } = d
  return {
    ...rest,
    fontFamily: font.trim(),
    fontSize: Number(size),
    shell: shell.trim() === '' ? null : shell.trim(),
    scrollback: Number(scrollback),
    lineHeight: Number(lineHeight),
    letterSpacing: Number(letterSpacing),
    logDir: logDir.trim() === '' ? null : logDir.trim(),
    defaultStartDir: d.defaultStartDir.trim()
  }
}
