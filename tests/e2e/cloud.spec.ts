// Import from a cloud account through the provider's CLI: a stand-in hcloud.cmd on PATH
// answers like Hetzner's; AWS (not on PATH here) explains what to install.
import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page
} from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openGroup } from '../helpers/settingsGroups'

let tmp: string
let app: ElectronApplication | null = null
let page: Page

test.skip(process.platform !== 'win32', 'Windows: the stand-in CLI is a .cmd file')

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-e2e-cloud-'))
  fs.writeFileSync(path.join(tmp, 'settings.json'), JSON.stringify({ restoreSession: false }))
  const bin = path.join(tmp, 'bin')
  fs.mkdirSync(bin)
  fs.writeFileSync(
    path.join(bin, 'hcloud.cmd'),
    '@echo off\r\necho [{"name":"edge-1","status":"running","public_net":{"ipv4":{"ip":"49.12.7.7"}},"datacenter":{"location":{"name":"fsn1"}}}]\r\n'
  )
  // Only the stand-in and Windows itself: no real cloud CLI is found.
  const sys = process.env.SystemRoot ?? 'C:\\Windows'
  app = await electron.launch({
    args: ['.'],
    env: {
      ...process.env,
      PATH: [bin, path.join(sys, 'System32'), sys].join(';'),
      Path: undefined as unknown as string,
      ProgramW6432: tmp,
      ProgramFiles: tmp,
      'ProgramFiles(x86)': tmp,
      LOCALAPPDATA: tmp,
      FUYPLEX_USER_DATA: tmp,
      FUYPLEX_E2E: '1'
    }
  })
  page = await app.firstWindow()
  await page.waitForSelector('.tab-pane.active .xterm', { timeout: 10000 })
})

test.afterAll(async () => {
  await app?.close()
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
})

test('servers from a cloud account become hosts', async () => {
  await page.keyboard.press('ControlOrMeta+,')
  const s = page.getByRole('dialog', { name: 'Settings' })
  await s.getByRole('button', { name: 'Import / Export' }).click()
  await openGroup(s, 'Import')
  const row = s.getByRole('group', { name: 'From a cloud account' })

  await row.getByRole('button', { name: 'Read servers' }).click()
  await expect(s.getByRole('alert')).toContainText('AWS CLI not found')
  await expect(s.getByRole('alert')).toContainText('winget install Amazon.AWSCLI')

  await row.getByLabel('Cloud provider').selectOption('hetzner')
  await row.getByRole('button', { name: 'Read servers' }).click()
  const pv = s.getByRole('region', { name: 'Import preview' })
  await expect(pv).toContainText('Hetzner Cloud')
  await pv.getByRole('button', { name: 'Import', exact: true }).click()
  await expect(s.getByRole('status', { name: 'Import result' })).toContainText('1 added')
  const hosts = await page.evaluate(() => window.fuyplex.listHosts())
  expect(hosts[0]).toMatchObject({
    name: 'edge-1',
    host: '49.12.7.7',
    username: 'root',
    group: 'Hetzner fsn1',
    protocol: 'ssh'
  })
})
