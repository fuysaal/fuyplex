import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Locator,
  type Page
} from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Snippet } from '../../src/shared/types'

test('snippet button bar and macro flags persist through editing and restart', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-e2e-snippets-'))
  const file = path.join(tmp, 'snippets.json')
  fs.writeFileSync(path.join(tmp, 'settings.json'), JSON.stringify({ restoreSession: false }))
  let app: ElectronApplication | undefined
  const launch = async (): Promise<Page> => {
    app = await electron.launch({
      args: ['.'],
      env: { ...process.env, FUYPLEX_USER_DATA: tmp, FUYPLEX_E2E: '1' }
    })
    const page = await app.firstWindow()
    await page.waitForSelector('.tab-pane.active .xterm')
    return page
  }
  const openSnippets = async (page: Page): Promise<Locator> => {
    await page.locator('.titlebar').getByRole('button', { name: 'Settings' }).click()
    const settings = page.getByRole('dialog', { name: 'Settings' })
    await settings.getByRole('button', { name: 'Snippets', exact: true }).click()
    return settings
  }
  const saved = (): Snippet[] => JSON.parse(fs.readFileSync(file, 'utf8')).snippets
  try {
    let page = await launch()
    let settings = await openSnippets(page)
    await settings.getByLabel('Name', { exact: true }).fill('Bar proof')
    await settings.getByLabel('Command', { exact: true }).fill('echo bar-proof')
    await settings.getByLabel('Show on the button bar').check()
    await settings.getByRole('button', { name: 'Add snippet' }).click()
    await expect(settings.getByText('Bar proof', { exact: true })).toBeVisible()

    await settings.getByLabel('Name', { exact: true }).fill('Macro proof')
    await settings.getByLabel('Macro (several steps)').check()
    await settings.getByLabel('Macro steps').fill('echo macro-proof\nwait: macro-proof')
    await settings.getByLabel('Show on the button bar').check()
    await settings.getByRole('button', { name: 'Add snippet' }).click()
    await expect(settings.getByText('Macro proof', { exact: true })).toBeVisible()
    expect(saved()).toEqual([
      expect.objectContaining({ name: 'Bar proof', bar: true }),
      expect.objectContaining({ name: 'Macro proof', bar: true, macro: true })
    ])
    await page.keyboard.press('Escape')
    await expect(
      page.getByRole('toolbar', { name: 'Button bar' }).getByRole('button', { name: 'Macro proof' })
    ).toBeVisible()
    await app!.close()
    app = undefined

    page = await launch()
    await expect(
      page.getByRole('toolbar', { name: 'Button bar' }).getByRole('button', { name: 'Bar proof' })
    ).toBeVisible()
    await expect(
      page.getByRole('toolbar', { name: 'Button bar' }).getByRole('button', { name: 'Macro proof' })
    ).toBeVisible()
    settings = await openSnippets(page)
    await settings
      .locator('.snippet-row')
      .filter({ hasText: 'Macro proof' })
      .getByRole('button', { name: 'Edit' })
      .click()
    await expect(settings.getByLabel('Macro (several steps)')).toBeChecked()
    await expect(settings.getByLabel('Show on the button bar')).toBeChecked()
    await settings.getByLabel('Macro (several steps)').uncheck()
    await settings.getByLabel('Show on the button bar').uncheck()
    await expect(settings.getByLabel('Macro (several steps)')).not.toBeChecked()
    await expect(settings.getByLabel('Show on the button bar')).not.toBeChecked()
    await settings.locator('textarea.snippet-input').fill('echo plain-proof')
    await settings.getByRole('button', { name: 'Save snippet' }).click()
    await expect(settings.getByRole('button', { name: 'Add snippet' })).toBeVisible()
    const edited = saved().find((s: { name: string }) => s.name === 'Macro proof')
    expect(edited).not.toHaveProperty('macro')
    expect(edited).not.toHaveProperty('bar')
    await page.keyboard.press('Escape')
    await expect(
      page.getByRole('toolbar', { name: 'Button bar' }).getByRole('button', { name: 'Macro proof' })
    ).toHaveCount(0)
    await expect(
      page.getByRole('toolbar', { name: 'Button bar' }).getByRole('button', { name: 'Bar proof' })
    ).toBeVisible()
  } finally {
    await app?.close()
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
  }
})
