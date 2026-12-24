import type { Settings } from '../../../../shared/types'

/**
 * Choices that make Fuyplex less safe than it starts. A badge marks each one while it
 * is chosen, and the Settings menu marks the pane. Only departures from the safe
 * defaults are listed: a default never shows a warning.
 */
/** The settings the risks read (a settings draft has them too). */
export type RiskFields = Pick<
  Settings,
  | 'pasteWarning'
  | 'productionGuard'
  | 'redactLogs'
  | 'sessionLogging'
  | 'listenerEnabled'
  | 'agentConfirmRisky'
  | 'sshAuditEnabled'
>

export interface Risk {
  key: keyof RiskFields
  pane: 'General' | 'Connections' | 'Features' | 'Security'
  /** True while the setting is on its risky side. */
  active(s: RiskFields): boolean
  why: string
}

export const RISKS: readonly Risk[] = [
  {
    key: 'pasteWarning',
    pane: 'General',
    active: (s) => !s.pasteWarning,
    why: 'A pasted text with several lines runs every line as a command at once.'
  },
  {
    key: 'productionGuard',
    pane: 'General',
    active: (s) => !s.productionGuard,
    why: 'PRODUCTION hosts get no extra confirmation for pastes and AI agent steps.'
  },
  {
    key: 'redactLogs',
    pane: 'General',
    active: (s) => s.sessionLogging && !s.redactLogs,
    why: 'Passwords and tokens shown or typed in plain commands are written to the log files as they are.'
  },
  {
    key: 'listenerEnabled',
    pane: 'Features',
    active: (s) => s.listenerEnabled,
    why: 'Lets Fuyplex open ports that other computers can connect to.'
  },
  {
    key: 'agentConfirmRisky',
    pane: 'Features',
    active: (s) => !s.agentConfirmRisky,
    why: 'The AI agent runs commands that delete data or stop services without asking.'
  },
  {
    key: 'sshAuditEnabled',
    pane: 'Connections',
    active: (s) => !s.sshAuditEnabled,
    why: 'Weak or outdated server security is no longer pointed out when you connect.'
  }
]

export const riskOf = (key: keyof RiskFields): Risk | undefined => RISKS.find((r) => r.key === key)

/** The reason to show beside `key` while it is risky, else null. */
export function riskText(key: keyof RiskFields, s: RiskFields): string | null {
  const r = riskOf(key)
  return r && r.active(s) ? r.why : null
}

/** Panes with at least one risky choice, and how many. */
export function riskyPanes(s: RiskFields): Map<string, number> {
  const m = new Map<string, number>()
  for (const r of RISKS) if (r.active(s)) m.set(r.pane, (m.get(r.pane) ?? 0) + 1)
  return m
}
