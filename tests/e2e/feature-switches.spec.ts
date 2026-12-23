// Settings > Features: what is switched off leaves the menus and Ctrl+K; the
// title bar's keyboard button opens the shortcut list.
import { _electron as electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { waitForShell } from '../helpers/shellReady'

test('a switched-off feature leaves Ctrl+K and its key does nothing; shortcuts open in one click', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-e2e-switch-'))
  fs.writeFileSync(path.join(tmp, 'settings.json'), JSON.stringify({ restoreSession: false }))
  const app = await electron.launch({
    args: ['.'],
    env: { ...process.env, FUYPLEX_USER_DATA: tmp, FUYPLEX_E2E: '1' }
  })
  const shot = async (n: string): Promise<void> => {
    if (process.env.FUYPLEX_SHOTS)
      await page.screenshot({ path: path.join(process.env.FUYPLEX_SHOTS, n + '.png') })
  }
  const page = await app.firstWindow()
  try {
    await waitForShell(page)
    const s = page.getByRole('dialog', { name: 'Settings' })
    const tunnels = page.getByRole('dialog', { name: /tunnels/i })
    const found = page.getByRole('option', { name: /tunnel/i })

    await page.keyboard.press('ControlOrMeta+Shift+T')
    await expect(tunnels).toBeVisible()
    await page.keyboard.press('Escape')
    await page.keyboard.press('ControlOrMeta+K')
    await page.keyboard.type('>tunnel')
    await expect(found.first()).toBeVisible()
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')

    await page.keyboard.press('ControlOrMeta+,')
    await s.getByRole('button', { name: 'Features' }).click()
    await shot('features-list')
    await s.getByLabel(/^Tunnels/).uncheck()
    await s.getByRole('button', { name: 'Save' }).click()
    await expect(s.getByRole('status')).toHaveText('Saved')
    await s.getByRole('button', { name: 'Connections' }).click()
    await shot('connections')
    await page.keyboard.press('Escape')

    await page.keyboard.press('ControlOrMeta+K')
    await page.keyboard.type('>tunnel')
    await page.waitForTimeout(500)
    await expect(found).toHaveCount(0)
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await page.keyboard.press('ControlOrMeta+Shift+T')
    await page.waitForTimeout(500)
    await expect(tunnels).toHaveCount(0)

    await page.getByRole('button', { name: 'Keyboard shortcuts' }).click()
    await expect(s.getByRole('heading', { name: 'Shortcuts' })).toBeVisible()
    await s.getByRole('searchbox', { name: 'Filter shortcuts' }).fill('shift+enter')
    await expect(s.getByText('New line without running the command')).toBeVisible()
    await shot('shortcuts-fixed')
  } finally {
    await app.close()
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
  }
})
