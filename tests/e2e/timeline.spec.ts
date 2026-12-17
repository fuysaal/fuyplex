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
import { waitForShell } from '../helpers/shellReady'
import { WIN } from '../helpers/sh'

let app: ElectronApplication
let page: Page
let tmp: string

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-e2e-'))
  app = await electron.launch({
    args: ['.'],
    env: { ...process.env, FUYPLEX_USER_DATA: tmp, FUYPLEX_E2E: '1' }
  })
  page = await app.firstWindow()
  await waitForShell(page)
})

test.afterAll(async () => {
  await app.close()
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
})

test('PowerShell commands land in the timeline with duration and exit code (Ctrl+Shift+Y)', async () => {
  test.skip(!WIN, 'Windows only: PowerShell and cmd')
  await page.locator('.tab-pane.active .xterm').click()
  await page.keyboard.type('cmd /c exit 3')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(1500)
  await page.keyboard.type('Start-Sleep -Milliseconds 1200; Write-Output "a > b"')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(2500)
  await page.keyboard.press('ControlOrMeta+Shift+Y')
  const d = page.getByRole('dialog', { name: 'Command timeline' })
  await expect(d).toBeVisible()
  const failed = d.getByLabel('Command cmd /c exit 3')
  await expect(failed).toBeVisible()
  await expect(failed.locator('.exit-bad')).toHaveText('3')
  const ok = d.getByLabel('Command Start-Sleep -Milliseconds 1200; Write-Output "a > b"')
  await expect(ok.locator('.exit-ok')).toHaveText('0')
  await expect(ok.locator('td').nth(1)).toHaveText(/^1\.\d s$/)
  await d.getByLabel('Failed only').check()
  await expect(d.locator('tbody tr')).toHaveCount(1)
  await page.screenshot({ path: path.resolve('test-results/screens/timeline.png') })
  await page.keyboard.press('Escape')
})
