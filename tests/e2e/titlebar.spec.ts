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
  await page.waitForSelector('.tab-pane.active .xterm')
})

test.afterAll(async () => {
  await app.close()
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
})

const box = (): ReturnType<Page['locator']> =>
  page.locator('.titlebar').getByRole('button', { name: 'Command palette' })

test('no search box by default; Ctrl+K opens the palette in the middle', async () => {
  await expect(box()).toHaveCount(0)
  await page.locator('.tab-pane.active .xterm').click()
  await page.keyboard.press('ControlOrMeta+k')
  const dlg = page.getByRole('dialog', { name: 'Quick connect' })
  await expect(dlg).toBeVisible()
  const r = (await dlg.boundingBox())!
  const vh = await page.evaluate(() => window.innerHeight)
  const vw = await page.evaluate(() => window.innerWidth)
  expect(Math.abs(r.x + r.width / 2 - vw / 2)).toBeLessThan(4)
  expect(r.y).toBeGreaterThan(vh * 0.2)
  expect(r.y).toBeLessThan(vh * 0.5)
  await page.keyboard.press('Escape')
  await expect(dlg).toBeHidden()
})

test('Settings > Appearance can show the search box; it opens the palette', async () => {
  await page.locator('.titlebar').getByRole('button', { name: 'Settings' }).click()
  const s = page.getByRole('dialog', { name: 'Settings' })
  await s.getByRole('button', { name: 'Appearance' }).click()
  await openGroup(s, 'Window and memory')
  await s.getByLabel('Show a search box in the title bar').check()
  await s.getByRole('button', { name: 'Save' }).click()
  await page.keyboard.press('Escape')
  await expect(box()).toBeVisible()
  await box().click()
  await expect(page.getByRole('dialog', { name: 'Quick connect' })).toBeVisible()
  await page.keyboard.press('Escape')
})

test('Settings > Reset to defaults loads the defaults; Save applies them', async () => {
  await page.locator('.titlebar').getByRole('button', { name: 'Settings' }).click()
  const s = page.getByRole('dialog', { name: 'Settings' })
  await s.getByRole('button', { name: 'Appearance' }).click()
  await openGroup(s, 'Window and memory')
  await expect(s.getByLabel('Show a search box in the title bar')).toBeChecked()
  await s.getByRole('button', { name: 'Reset to defaults…' }).click()
  await page.getByRole('button', { name: 'Load defaults' }).click()
  await expect(s.getByText('Defaults loaded — press Save to apply.')).toBeVisible()
  await openGroup(s, 'Window and memory')
  await expect(s.getByLabel('Show a search box in the title bar')).not.toBeChecked()
  await s.getByRole('button', { name: 'Save' }).click()
  await page.keyboard.press('Escape')
  await expect(box()).toHaveCount(0)
})
