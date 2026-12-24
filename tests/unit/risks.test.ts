import { describe, it, expect } from 'vitest'
import { RISKS, riskyPanes } from '../../src/renderer/src/components/settings/risks'
import { DEFAULT_SETTINGS } from '../../src/shared/settingsDefaults'

describe('risk badges', () => {
  it('the defaults never show a warning', () => {
    expect(riskyPanes(DEFAULT_SETTINGS).size).toBe(0)
    for (const r of RISKS) expect(r.active(DEFAULT_SETTINGS), r.key).toBe(false)
  })

  it('each risky choice marks its pane, counted', () => {
    const m = riskyPanes({
      ...DEFAULT_SETTINGS,
      pasteWarning: false,
      listenerEnabled: true,
      agentConfirmRisky: false,
      sshAuditEnabled: false
    })
    expect(m.get('General')).toBe(1)
    expect(m.get('Features')).toBe(2)
    expect(m.get('Connections')).toBe(1)
  })

  it('unmasked logs only count while logging is on', () => {
    expect(riskyPanes({ ...DEFAULT_SETTINGS, redactLogs: false, sessionLogging: false }).size).toBe(
      0
    )
    expect(
      riskyPanes({ ...DEFAULT_SETTINGS, redactLogs: false, sessionLogging: true }).get('General')
    ).toBe(1)
  })
})
