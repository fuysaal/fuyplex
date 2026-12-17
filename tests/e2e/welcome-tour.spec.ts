// First start: Welcome, then a guided tour that moves on as the user tries each step.
import { _electron as electron, expect, test, type Page } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { waitForShell } from '../helpers/shellReady'

const shot = async (page: Page, name: string): Promise<void> => {
  if (!process.env.FUYPLEX_SHOTS) return
  await page.waitForTimeout(450)
  await page.screenshot({ path: path.join(process.env.FUYPLEX_SHOTS, name) })
}

test('Welcome once, then the tour follows what the user does', async () => {
  test.setTimeout(90_000)
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-e2e-welcome-'))
  fs.writeFileSync(path.join(tmp, 'settings.json'), JSON.stringify({ restoreSession: false }))
  const env = { ...process.env, FUYPLEX_USER_DATA: tmp, FUYPLEX_E2E: '1', FUYPLEX_E2E_WELCOME: '1' }
  let app = await electron.launch({ args: ['.'], env })
  try {
    let page = await app.firstWindow()
    const welcome = page.getByRole('dialog', { name: 'Welcome to Fuyplex' })
    await expect(welcome).toBeVisible({ timeout: 20_000 })
    await shot(page, 'welcome.png')
    await welcome.getByRole('button', { name: 'Show me around' }).click()
    await expect(welcome).toHaveCount(0)

    const tour = page.getByRole('dialog', { name: 'Guided tour' })
    await expect(tour).toContainText('Open a terminal')
    await expect(tour).toContainText('1 of 6')
    await waitForShell(page)
    await shot(page, 'tour-1.png')
    await page.keyboard.press('ControlOrMeta+t')
    await expect(tour).toContainText('Split the screen', { timeout: 5000 })

    await page.keyboard.press('ControlOrMeta+Shift+ArrowRight')
    await expect(tour).toContainText('Your servers', { timeout: 5000 })
    await shot(page, 'tour-3.png')

    await page.locator('.titlebar').getByRole('button', { name: 'Hosts' }).click()
    await expect(tour).toContainText('Add a server', { timeout: 5000 })
    await shot(page, 'tour-4.png')
    await tour.getByRole('button', { name: 'Next' }).click()

    await expect(tour).toContainText('Connect in a few keys')
    await page.locator('.xterm').last().click()
    await page.keyboard.press('ControlOrMeta+k')
    const palette = page.getByRole('dialog', { name: 'Quick connect' })
    await expect(palette).toBeVisible()
    // The card waits while a dialog is open, then goes on.
    await expect(tour).toBeHidden()
    await page.keyboard.press('Escape')
    await expect(tour).toContainText('Everything else', { timeout: 5000 })
    await shot(page, 'tour-6.png')
    await tour.getByRole('button', { name: 'Finish' }).click()
    await expect(tour).toHaveCount(0)
    expect(JSON.parse(fs.readFileSync(path.join(tmp, 'onboarding.json'), 'utf8')).welcomeDone).toBe(
      true
    )

    // Not again on the next start; Settings > About starts the tour again.
    await app.close()
    app = await electron.launch({ args: ['.'], env })
    page = await app.firstWindow()
    await waitForShell(page)
    await page.waitForTimeout(800)
    await expect(page.getByRole('dialog', { name: 'Welcome to Fuyplex' })).toHaveCount(0)
    await page.keyboard.press('ControlOrMeta+,')
    const s = page.getByRole('dialog', { name: 'Settings' })
    await s.getByRole('button', { name: 'About', exact: true }).click()
    await s.getByRole('button', { name: 'Start the guided tour' }).click()
    await expect(s).toHaveCount(0)
    await expect(page.getByRole('dialog', { name: 'Guided tour' })).toContainText('1 of 6')
    await page
      .getByRole('dialog', { name: 'Guided tour' })
      .getByRole('button', { name: 'Skip tour' })
      .click()
    await expect(page.getByRole('dialog', { name: 'Guided tour' })).toHaveCount(0)
  } finally {
    await app.close()
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
  }
})
