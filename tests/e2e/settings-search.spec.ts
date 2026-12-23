// Settings: "Search settings" finds a setting in any pane and shows where it is.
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

let app: ElectronApplication
let page: Page
let tmp: string

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-e2e-search-'))
  fs.writeFileSync(path.join(tmp, 'settings.json'), JSON.stringify({ restoreSession: false }))
  app = await electron.launch({
    args: ['.'],
    env: { ...process.env, FUYPLEX_USER_DATA: tmp, FUYPLEX_E2E: '1' }
  })
  page = await app.firstWindow()
  await waitForShell(page)
})

test.afterAll(async () => {
  await app?.close()
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
})

test('typing finds a setting; Enter opens its pane and marks it; Esc clears, then closes', async () => {
  await page.keyboard.press('ControlOrMeta+,')
  const s = page.getByRole('dialog', { name: 'Settings' })
  const box = s.getByRole('searchbox', { name: 'Search settings' })
  await expect(box).toBeFocused()
  await page.keyboard.type('pageant')
  const results = s.getByRole('listbox', { name: 'Search results' })
  await expect(results.getByRole('option').first()).toContainText('SSH agent')
  await page.keyboard.press('Enter')
  await expect(s.getByRole('heading', { name: 'Connections' })).toBeVisible()
  await expect(s.locator('.search-hit')).toContainText('SSH agent')
  await expect(box).toHaveValue('')

  // Mouse, from another pane.
  await box.fill('dark')
  await results.getByRole('option', { name: /Theme/ }).click()
  await expect(s.getByRole('heading', { name: 'Appearance' })).toBeVisible()
  await expect(s.locator('.search-hit')).toContainText('Theme')

  await box.fill('zzzz')
  await expect(results).toContainText('No setting matches.')
  await box.press('Escape')
  await expect(box).toHaveValue('')
  await expect(s).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(s).toHaveCount(0)
})
