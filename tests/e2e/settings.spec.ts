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
import { MAC, WIN, keyLabel } from '../helpers/sh'

test.describe.configure({ mode: 'serial' })

let app: ElectronApplication
let page: Page
let tmp: string

async function launch(): Promise<void> {
  app = await electron.launch({
    args: ['.'],
    env: { ...process.env, FUYPLEX_USER_DATA: tmp, FUYPLEX_E2E: '1' }
  })
  page = await app.firstWindow()
  await waitForShell(page)
}

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-e2e-settings-'))
  await launch()
})

test.afterAll(async () => {
  await app.close()
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
})

const tabs = (): ReturnType<Page['locator']> => page.locator('.titlebar .tab')
const settings = (): ReturnType<Page['locator']> => page.getByRole('dialog', { name: 'Settings' })

async function openShortcuts(): Promise<void> {
  await page.keyboard.press('ControlOrMeta+,')
  await expect(settings()).toBeVisible()
  await settings().getByRole('button', { name: 'Shortcuts' }).click()
}

async function closeSettings(): Promise<void> {
  await page.keyboard.press('Escape')
  await expect(settings()).toHaveCount(0)
  await focusTerm()
}

test('rebinding New tab applies live and the old chord stops working', async () => {
  await focusTerm()
  await openShortcuts()
  await settings()
    .getByRole('button', { name: `Change ${keyLabel('Ctrl+T')} for New tab` })
    .click()
  await page.keyboard.press('ControlOrMeta+Shift+Q')
  await expect(
    settings().getByRole('button', { name: `Change ${keyLabel('Ctrl+Shift+Q')} for New tab` })
  ).toBeVisible()
  await closeSettings()

  const before = await tabs().count()
  await page.keyboard.press('ControlOrMeta+T')
  await page.waitForTimeout(500)
  await expect(tabs()).toHaveCount(before)
  await page.keyboard.press('ControlOrMeta+Shift+Q')
  await expect(tabs()).toHaveCount(before + 1)
})

test('title bar gear button opens settings', async () => {
  await page.locator('.titlebar').getByRole('button', { name: 'Settings' }).click()
  await expect(settings()).toBeVisible()
  await closeSettings()
})

test('settings window shows the shortcuts screen', async () => {
  await openShortcuts()
  await settings().getByRole('button', { name: 'Reset all to defaults' }).scrollIntoViewIfNeeded()
  await page.screenshot({
    path: path.join(__dirname, '..', '..', 'test-results', 'screens', 'task-3-shortcuts.png')
  })
  await closeSettings()
})

test('the rebinding persists across a restart', async () => {
  await app.close()
  await launch()
  await focusTerm()
  const before = await tabs().count()
  await page.keyboard.press('ControlOrMeta+T')
  await page.waitForTimeout(500)
  await expect(tabs()).toHaveCount(before)
  await page.keyboard.press('ControlOrMeta+Shift+Q')
  await expect(tabs()).toHaveCount(before + 1)
})

test('recording Ctrl+W does not close a pane and shows the conflict', async () => {
  await page.keyboard.press('ControlOrMeta+Shift+ArrowRight')
  await expect(page.locator('.tab-pane.active .xterm:visible')).toHaveCount(2)
  const panes = await page.locator('.xterm').count()
  await openShortcuts()
  await settings().getByRole('button', { name: 'Add shortcut for Rename tab' }).click()
  await page.keyboard.press('ControlOrMeta+W')
  const row = settings().locator('[data-action="tab.rename"]')
  await expect(row.getByRole('alert')).toContainText('Used by Close pane')
  await row.getByRole('button', { name: 'Cancel' }).click()
  await expect(settings().locator('[data-action="pane.close"] kbd').first()).toHaveText(
    keyLabel('Ctrl')
  )
  await closeSettings()
  await expect(page.locator('.xterm')).toHaveCount(panes)
})

test('recording a taken chord asks before replacing; Cancel keeps both', async () => {
  await openShortcuts()
  await settings().getByRole('button', { name: 'Add shortcut for Split right' }).click()
  await page.keyboard.press('ControlOrMeta+Shift+Q')
  const row = settings().locator('[data-action="pane.splitRight"]')
  await expect(row.getByRole('alert')).toContainText('Used by New tab')
  await row.getByRole('button', { name: 'Cancel' }).click()
  await expect(
    settings().getByRole('button', { name: `Change ${keyLabel('Ctrl+Shift+Q')} for New tab` })
  ).toBeVisible()
  await expect(row.getByRole('button', { name: `Change ${keyLabel('Ctrl+Shift+N')}` })).toHaveCount(
    0
  )
  await closeSettings()
})

test('Esc while recording cancels only the recording', async () => {
  await openShortcuts()
  await settings().getByRole('button', { name: 'Add shortcut for Find', exact: true }).click()
  await expect(settings().getByRole('status')).toContainText('Press a key combination')
  await page.keyboard.press('Escape')
  await expect(settings().getByRole('status')).toHaveCount(0)
  await expect(settings()).toBeVisible()
  await closeSettings()
})

test('Reset all restores Ctrl+T', async () => {
  await openShortcuts()
  await settings().getByRole('button', { name: 'Reset all to defaults' }).click()
  await page.getByRole('button', { name: 'Reset all', exact: true }).click()
  await expect(
    settings().getByRole('button', { name: `Change ${keyLabel('Ctrl+T')} for New tab` })
  ).toBeVisible()
  await closeSettings()
  const before = await tabs().count()
  await page.keyboard.press('ControlOrMeta+T')
  await expect(tabs()).toHaveCount(before + 1)
})

function focusTerm(): Promise<void> {
  return page.locator('.tab-pane.active .xterm:visible').first().click()
}

test('bindings survive switching panes after Reset all', async () => {
  await openShortcuts()
  await settings().getByRole('button', { name: 'Reset all to defaults' }).click()
  await page.getByRole('button', { name: 'Reset all', exact: true }).click()
  await settings()
    .getByRole('button', { name: `Change ${keyLabel('Ctrl+T')} for New tab` })
    .click()
  await page.keyboard.press('ControlOrMeta+Shift+Q')
  await settings().getByRole('button', { name: 'About' }).click()
  await settings().getByRole('button', { name: 'Shortcuts' }).click()
  await expect(
    settings().getByRole('button', { name: `Change ${keyLabel('Ctrl+Shift+Q')} for New tab` })
  ).toBeVisible()
  await closeSettings()
  const before = await tabs().count()
  await page.keyboard.press('ControlOrMeta+Shift+Q')
  await expect(tabs()).toHaveCount(before + 1)
})

test('bare keys are refused and Esc dismisses only the conflict prompt', async () => {
  await openShortcuts()
  await settings().getByRole('button', { name: 'Add shortcut for Find', exact: true }).click()
  await page.keyboard.press('a')
  await expect(settings().getByRole('status')).toContainText(
    MAC ? 'Add ⌘, ⌥ or ⌃' : `Add Ctrl, Alt or ${WIN ? 'Win' : 'Super'}`
  )
  await page.keyboard.press('ControlOrMeta+Shift+Q')
  const row = settings().locator('[data-action="term.find"]')
  await expect(row.getByRole('alert')).toContainText('Used by New tab')
  await page.keyboard.press('Escape')
  await expect(row.getByRole('alert')).toHaveCount(0)
  await expect(settings()).toBeVisible()
  await closeSettings()
})

test('per-row Reset explains a default held by another action', async () => {
  await openShortcuts()
  await settings().getByRole('button', { name: 'Reset all to defaults' }).click()
  await page.getByRole('button', { name: 'Reset all', exact: true }).click()
  // Give Ctrl+T to Split right (confirmed), then reset New tab.
  await settings().getByRole('button', { name: 'Add shortcut for Split right' }).click()
  await page.keyboard.press('ControlOrMeta+T')
  await settings()
    .locator('[data-action="pane.splitRight"]')
    .getByRole('button', { name: 'Replace' })
    .click()
  const row = settings().locator('[data-action="tab.new"]')
  await row.getByRole('button', { name: 'Reset New tab' }).click()
  await expect(row.getByRole('status')).toContainText(
    `${keyLabel('Ctrl+T')} is used by Split right, not restored`
  )
  await settings().getByRole('button', { name: 'Reset all to defaults' }).click()
  await page.getByRole('button', { name: 'Reset all', exact: true }).click()
  await closeSettings()
})

test('the Shell box lists every detected shell even when it already holds one', async () => {
  await page.keyboard.press('ControlOrMeta+,')
  await expect(settings()).toBeVisible()
  await settings().getByRole('button', { name: 'General', exact: true }).click()
  const shell = settings().getByRole('combobox', { name: 'Shell' })
  await shell.fill('cmd')
  await shell.blur()
  await expect(page.getByRole('listbox')).toHaveCount(0)
  await shell.click()
  const options = page.getByRole('listbox').getByRole('option')
  expect(await options.count()).toBeGreaterThan(1)
  await page.screenshot({ path: 'test-results/screens/shell-combo.png' })
  // Pick a shell this platform actually detects: PowerShell on Windows, the
  // first listed Unix shell (bash, sh, …) elsewhere.
  if (WIN)
    await options
      .filter({ hasText: 'pwsh' })
      .or(options.filter({ hasText: 'powershell' }))
      .first()
      .click()
  else await options.first().click()
  await expect(shell).not.toHaveValue('cmd')
  await expect(page.getByRole('listbox')).toHaveCount(0)
  // Escape closes the list first, then the window.
  await shell.press('ArrowDown')
  await expect(page.getByRole('listbox')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('listbox')).toHaveCount(0)
  await expect(settings()).toBeVisible()
  // The pick is a draft; closing without Save keeps the saved shell.
  await settings().getByRole('button', { name: 'Close', exact: true }).click()
  await expect(settings()).toHaveCount(0)
})
