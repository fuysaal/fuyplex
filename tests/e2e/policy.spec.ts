import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page
} from '@playwright/test'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { waitForShell } from '../helpers/shellReady'
import { WIN } from '../helpers/sh'

let app: ElectronApplication
let page: Page
let tmp: string
/** A private registry key (never the real HKLM/HKCU Policies key). */
const KEY = `HKCU\\Software\\FuyplexE2E\\Policies-${process.pid}`
const VALUES: Array<[string, 'REG_DWORD' | 'REG_SZ', string]> = [
  ['DisableAI', 'REG_DWORD', '1'],
  ['RequireServerSecurityCheck', 'REG_DWORD', '1'],
  ['DisablePasswordSaving', 'REG_DWORD', '1'],
  ['DisableTelnet', 'REG_DWORD', '1']
]

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-e2e-policy-'))
  const policyFile = path.join(tmp, 'policy.json')
  if (WIN) {
    for (const [name, type, data] of VALUES)
      execFileSync('reg.exe', ['add', KEY, '/v', name, '/t', type, '/d', data, '/f'])
  } else {
    fs.writeFileSync(
      policyFile,
      JSON.stringify(Object.fromEntries(VALUES.map(([n, , d]) => [n, Number(d)])))
    )
  }
  fs.mkdirSync(path.join(tmp, 'data'))
  // The user had the AI on and the security check off: the policy overrides both.
  fs.writeFileSync(
    path.join(tmp, 'data', 'settings.json'),
    JSON.stringify({ aiEnabled: true, sshAuditEnabled: false })
  )
  app = await electron.launch({
    args: ['.'],
    env: {
      ...process.env,
      FUYPLEX_USER_DATA: path.join(tmp, 'data'),
      FUYPLEX_E2E: '1',
      ...(WIN ? { FUYPLEX_POLICY_KEY: KEY } : { FUYPLEX_POLICY_FILE: policyFile })
    }
  })
  page = await app.firstWindow()
  await waitForShell(page)
})

test.afterAll(async () => {
  await app?.close()
  if (WIN) {
    try {
      execFileSync('reg.exe', ['delete', 'HKCU\\Software\\FuyplexE2E', '/f'])
    } catch {
      /* already gone */
    }
  }
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
})

const settings = (): ReturnType<Page['locator']> => page.getByRole('dialog', { name: 'Settings' })

test('managed settings show the forced value, cannot be changed, and say who set them', async () => {
  await page.keyboard.press('ControlOrMeta+,')
  await settings().getByRole('button', { name: 'Features' }).click()
  await expect(settings().getByRole('note')).toHaveText(
    'Some settings are managed by your organization.'
  )
  const ai = settings().getByLabel(/Local AI assistant/)
  await expect(ai).not.toBeChecked()
  await expect(ai).toBeDisabled()
  await settings().getByRole('button', { name: 'Connections' }).click()
  const audit = settings().getByLabel(/Check a server's security on connect/)
  await expect(audit).toBeChecked()
  await expect(audit).toBeDisabled()
  await expect(settings().getByText('Set by your administrator.').first()).toBeVisible()
  await page.screenshot({ path: path.resolve('test-results/screens/policy-managed.png') })
  // Saving keeps the forced values even if the file says otherwise.
  await settings().getByRole('button', { name: 'Save' }).click()
  const s = await page.evaluate(() => window.fuyplex.getSettings())
  expect(s.aiEnabled).toBe(false)
  expect(s.sshAuditEnabled).toBe(true)
  await page.keyboard.press('Escape')
})

test('no saved passwords: the host form says so and nothing is stored', async () => {
  await page.keyboard.press('ControlOrMeta+Shift+N')
  const d = page.getByRole('dialog', { name: 'New host' })
  await expect(d.getByText(/does not allow saved passwords/)).toBeVisible()
  await d.getByLabel('Name', { exact: true }).fill('srv')
  await d.getByLabel('Host', { exact: true }).fill('10.0.0.9')
  await d.getByLabel('Username').fill('ops')
  await d.getByRole('button', { name: 'Save' }).click()
  await expect(d).toHaveCount(0)
  const hosts = JSON.parse(fs.readFileSync(path.join(tmp, 'data', 'hosts.json'), 'utf8'))
  expect(hosts.hosts[0].secret).toBeUndefined()
})
