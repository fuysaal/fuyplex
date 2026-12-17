// Settings: choices that lower security are marked while they are chosen.
import { _electron as electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { waitForShell } from '../helpers/shellReady'
import { openGroup } from '../helpers/settingsGroups'

test('a risky choice gets a badge and marks its pane; the defaults show none', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-e2e-risk-'))
  fs.writeFileSync(path.join(tmp, 'settings.json'), JSON.stringify({ restoreSession: false }))
  const app = await electron.launch({
    args: ['.'],
    env: { ...process.env, FUYPLEX_USER_DATA: tmp, FUYPLEX_E2E: '1' }
  })
  try {
    const page = await app.firstWindow()
    await waitForShell(page)
    await page.keyboard.press('ControlOrMeta+,')
    const s = page.getByRole('dialog', { name: 'Settings' })
    const nav = s.getByRole('navigation', { name: 'Settings sections' })
    await expect(s.locator('.risk-badge')).toHaveCount(0)
    await expect(nav.locator('.nav-risk-dot')).toHaveCount(0)

    await nav.getByRole('button', { name: 'Features' }).click()
    await openGroup(s, 'Connections')
    await s.getByLabel(/Reverse-shell listener/).check()
    const badge = s.getByRole('note', { name: /Lowers security: Lets Fuyplex open ports/ })
    await expect(badge).toBeVisible()
    await expect(nav.getByRole('img', { name: '1 setting here lowers security' })).toHaveCount(0)
    await expect(nav.getByRole('img', { name: '1 setting here lower security' })).toBeVisible()
    if (process.env.FUYPLEX_SHOTS) {
      await badge.hover()
      await page.waitForTimeout(400)
      await page.screenshot({ path: path.join(process.env.FUYPLEX_SHOTS, 'risk-badge.png') })
    }

    await openGroup(s, 'Connections')
    await s.getByLabel(/Reverse-shell listener/).uncheck()
    await expect(badge).toHaveCount(0)
    await expect(nav.locator('.nav-risk-dot')).toHaveCount(0)

    await nav.getByRole('button', { name: 'General' }).click()
    await s.getByRole('button', { name: /Pasting and safety/ }).click()
    await s.getByLabel(/Ask before pasting text with several lines/).uncheck()
    await expect(s.getByRole('note', { name: /Lowers security: A pasted text/ })).toBeVisible()
  } finally {
    await app.close()
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
  }
})
