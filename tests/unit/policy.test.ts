import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import {
  POLICY_NAMES,
  applyPolicy,
  parseRegQuery,
  policy,
  policyFrom,
  preloadPolicy,
  readPolicy,
  policySummary,
  setPolicyForTest
} from '../../src/main/policy'
import { DEFAULT_SETTINGS } from '../../src/shared/settingsDefaults'

afterEach(() => setPolicyForTest(null))

const REG = [
  '',
  'HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\Fuyplex',
  '    DisableAI    REG_DWORD    0x1',
  '    RequireLock    REG_DWORD    0x1',
  '    LockIdleMinutes    REG_DWORD    0x5',
  '    SessionLogFolder    REG_SZ    D:\\Logs\\Fuyplex',
  '    DisableTelnet    REG_DWORD    0x0',
  '    Unknown    REG_DWORD    0x1',
  ''
].join('\r\n')

describe('administrator policy', () => {
  test('reg query output becomes a policy; unknown names and bad values are ignored', () => {
    const p = policyFrom(parseRegQuery(REG))
    expect(p).toEqual({
      disableAI: true,
      requireLock: true,
      lockIdleMinutes: 5,
      sessionLogFolder: 'D:\\Logs\\Fuyplex',
      disableTelnet: false
    })
    expect(policyFrom({ LockIdleMinutes: 9999, RequireLock: 7, SessionLogFolder: '  ' })).toEqual(
      {}
    )
  })

  test('policy values beat the user settings; the summary lists what is managed', () => {
    const p = policyFrom({ DisableAI: 1, RequireServerSecurityCheck: 1, DisablePasswordSaving: 1 })
    const s = applyPolicy({ ...DEFAULT_SETTINGS, aiEnabled: true, sshAuditEnabled: false }, p)
    expect(s.aiEnabled).toBe(false)
    expect(s.sshAuditEnabled).toBe(true)
    expect(policySummary(p)).toEqual({
      managed: ['aiEnabled', 'sshAuditEnabled'],
      disablePasswordSaving: true,
      disableTelnet: false,
      disableAgentForwarding: false,
      disableUpdateCheck: false
    })
    expect(applyPolicy(DEFAULT_SETTINGS, {})).toEqual(DEFAULT_SETTINGS)
  })

  test('the ADMX template and the code use the same value names', () => {
    const admx = fs.readFileSync(path.resolve('build/policies/fuyplex.admx'), 'utf8')
    const inAdmx = new Set([...admx.matchAll(/valueName="([A-Za-z]+)"/g)].map((m) => m[1]))
    expect([...inAdmx].sort()).toEqual(Object.keys(POLICY_NAMES).sort())
  })
})

test('test overrides are ignored outside a source run (an installed Fuyplex)', async () => {
  const { testHooksAllowed } = await import('../../src/main/testHooks')
  // Plain Node, like a packaged app: process.defaultApp is not set.
  expect(testHooksAllowed({ FUYPLEX_E2E: '1' })).toBe(false)
})

test('agent forwarding and the update check can be turned off for everyone', () => {
  const p = policyFrom({ DisableAgentForwarding: 1, DisableUpdateCheck: true })
  expect(p).toEqual({ disableAgentForwarding: true, disableUpdateCheck: true })
  expect(policySummary(p)).toMatchObject({ disableAgentForwarding: true, disableUpdateCheck: true })
})

test('the read at start gives the same policy as the blocking read, once', async () => {
  const first = preloadPolicy()
  expect(preloadPolicy()).toBe(first)
  await first
  expect(policy()).toEqual(readPolicy())
})

test('a policy that is already known is not replaced by the read at start', async () => {
  const known = { disableAI: true }
  const read = preloadPolicy()
  setPolicyForTest(known)
  await read
  expect(policy()).toBe(known)
})
