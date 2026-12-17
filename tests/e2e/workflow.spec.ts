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
import { shortHost } from '../../src/shared/prompt'
import { waitForShell } from '../helpers/shellReady'
import { WIN, cdSystem, echoPwd, keyLabel, systemPromptRe, whereSystem } from '../helpers/sh'

let app: ElectronApplication
let page: Page
let tmp: string

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-e2e-workflow-'))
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

const tabTitles = (): Promise<string[]> => page.locator('.titlebar .tab-title').allTextContents()

/** Text of the most recently opened terminal, lower-cased. */
const lastTerminalText = (): Promise<string> =>
  page.evaluate(() => {
    type T = {
      buffer: {
        active: { length: number; getLine(i: number): { translateToString(t: boolean): string } }
      }
    }
    const terms = [
      ...(window as unknown as { __fuyplexTerms: Map<string, T> }).__fuyplexTerms.values()
    ]
    const b = terms[terms.length - 1].buffer.active
    return Array.from({ length: b.length }, (_, i) => b.getLine(i).translateToString(true))
      .join('\n')
      .toLowerCase()
  })

test('a split opens in the folder of the pane it was split from', async () => {
  await page.locator('.tab-pane.active .xterm').first().click()
  await page.keyboard.type(cdSystem)
  await page.keyboard.press('Enter')
  await expect.poll(lastTerminalText, { timeout: 15000 }).toMatch(systemPromptRe)
  await page.keyboard.press('ControlOrMeta+Shift+ArrowRight')
  await expect(page.locator('.tab-pane.active .xterm')).toHaveCount(2)
  await page.keyboard.type(echoPwd)
  await page.keyboard.press('Enter')
  await expect.poll(lastTerminalText, { timeout: 15000 }).toContain(whereSystem)
  await page.screenshot({ path: path.resolve('test-results/screens/split-same-folder.png') })
})

test('a host shortcut opens the host from anywhere; the sidebar shows it', async () => {
  await page.locator('.titlebar').getByRole('button', { name: 'Hosts' }).click()
  await page.getByRole('button', { name: 'New host' }).click()
  const d = page.getByRole('dialog', { name: 'New host' })
  await d.getByLabel('Name', { exact: true }).fill('nowhere')
  await d.getByLabel('Host', { exact: true }).fill('127.0.0.1')
  await d.getByLabel('Port', { exact: true }).fill('1')
  await d.getByLabel('Username').fill('me')
  await d.getByRole('button', { name: 'Set shortcut' }).click()
  // An app shortcut is refused with the action's name.
  await page.keyboard.press('ControlOrMeta+T')
  await expect(d.locator('.field-warning')).toContainText('Already used by')
  await d.getByRole('button', { name: 'Change' }).click()
  await page.keyboard.press('ControlOrMeta+Alt+9')
  await expect(d.locator('.field-warning')).toHaveCount(0)
  await d.getByRole('button', { name: 'Save' }).click()
  await expect(d).toHaveCount(0)
  await expect(page.locator('.sidebar .host-item', { hasText: 'nowhere' })).toContainText(
    keyLabel('Ctrl+Alt+9')
  )

  const before = (await tabTitles()).length
  await page.locator('.tab-pane.active .xterm').first().click()
  await page.keyboard.press('ControlOrMeta+Alt+9')
  await expect.poll(async () => (await tabTitles()).length).toBe(before + 1)
  expect((await tabTitles()).at(-1)).toContain('nowhere')

  // Double-click opens it too.
  await page.locator('.sidebar .host-item', { hasText: 'nowhere' }).dblclick()
  await expect.poll(async () => (await tabTitles()).length).toBe(before + 2)
})

const hasWsl = fs.existsSync(
  path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'wsl.exe')
)

test('WSL: a split opens in the same Linux folder', async () => {
  test.skip(!hasWsl, 'WSL is not installed')
  await page.locator('.tab-pane.active .xterm').first().click()
  await page.keyboard.press('ControlOrMeta+Shift+L')
  const wslName = await page.evaluate(
    async () => (await window.fuyplex.listShells()).find((s) => s.id === 'wsl')?.label ?? 'WSL'
  )
  await expect.poll(async () => (await tabTitles()).at(-1)).toBe(wslName)
  await page.waitForTimeout(3000)
  await page.keyboard.type('cd /var/log && echo ready-$((40+2))')
  await page.keyboard.press('Enter')
  await expect.poll(lastTerminalText, { timeout: 30000 }).toContain('ready-42')
  await page.keyboard.press('ControlOrMeta+Shift+ArrowRight')
  await expect(page.locator('.tab-pane.active .xterm')).toHaveCount(2)
  await page.waitForTimeout(3000)
  await page.keyboard.type('echo "where=$PWD"')
  await page.keyboard.press('Enter')
  await expect.poll(lastTerminalText, { timeout: 30000 }).toContain('where=/var/log')
})

test('Settings > Prompt: Classic style shows user@host folder % in new terminals', async () => {
  await page.locator('.titlebar').getByRole('button', { name: 'Settings' }).click()
  const dlg = page.getByRole('dialog', { name: 'Settings' })
  await dlg.getByRole('button', { name: 'Prompt' }).click()
  await dlg.getByLabel('Style').selectOption('macos')
  await expect(dlg.getByLabel('Prompt preview')).toHaveText(/you@pc demo %/)
  await dlg.getByLabel('Style').selectOption('custom')
  await dlg.getByLabel('Template').fill('[{dir}]{nl}{user} ➜ ')
  await expect(dlg.getByLabel('Prompt preview')).toContainText('[demo]')
  await page.screenshot({ path: path.resolve('test-results/screens/prompt-settings.png') })
  await dlg.getByLabel('Style').selectOption('macos')
  await dlg.getByRole('button', { name: 'Save' }).click()
  await expect(dlg.getByRole('status')).toHaveText('Saved')
  await page.keyboard.press('Escape')
  await expect(dlg).toHaveCount(0)

  // A new terminal of the default shell (PowerShell on Windows).
  await page.keyboard.press(WIN ? 'ControlOrMeta+Shift+P' : 'ControlOrMeta+T')
  // The prompt shows the short name (bash \h), as macOS reports "name.local".
  const host = shortHost(os.hostname())
  const user = os.userInfo().username.toLowerCase()
  await expect
    .poll(lastTerminalText, { timeout: 20000 })
    // The home folder is "~" on Linux / macOS (as in Terminal.app), its name on Windows.
    .toContain(`${user}@${host} ${WIN ? path.basename(os.homedir()).toLowerCase() : '~'} %`)
  await page.screenshot({ path: path.resolve('test-results/screens/prompt-macos.png') })
})

test('the hosts panel can be resized and keeps its width', async () => {
  const bar = page.getByRole('complementary', { name: 'Hosts' })
  if (!(await bar.isVisible()))
    await page.locator('.titlebar').getByRole('button', { name: 'Hosts' }).click()
  const handle = page.getByRole('separator', { name: 'Resize hosts panel' })
  const box = (await handle.boundingBox())!
  const w0 = (await bar.boundingBox())!.width
  await page.mouse.move(box.x + box.width / 2, box.y + 200)
  await page.mouse.down()
  await page.mouse.move(box.x + 120, box.y + 200, { steps: 5 })
  await page.mouse.up()
  await expect.poll(async () => (await bar.boundingBox())!.width).toBeGreaterThan(w0 + 100)
  const w1 = (await bar.boundingBox())!.width
  // Remembered when the panel is shown again.
  await page.locator('.titlebar').getByRole('button', { name: 'Hosts' }).click()
  await page.locator('.titlebar').getByRole('button', { name: 'Hosts' }).click()
  await expect.poll(async () => (await bar.boundingBox())!.width).toBe(w1)
  // Double-click resets.
  await handle.dblclick()
  await expect.poll(async () => (await bar.boundingBox())!.width).toBe(240)
})

test('Ctrl+Shift+N opens the new host form; Ctrl+Alt+S opens Settings', async () => {
  await page.locator('.tab-pane.active').click()
  await page.keyboard.press('ControlOrMeta+Shift+N')
  const d = page.getByRole('dialog', { name: 'New host' })
  await expect(d).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(d).toHaveCount(0)
  await page.keyboard.press('ControlOrMeta+Alt+S')
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible()
  await page.keyboard.press('Escape')
})

test('Logs tab: retention setting, list, search and delete', async () => {
  // Turn logging on with a custom retention, then record a session.
  await page.keyboard.press('ControlOrMeta+,')
  const dlg = page.getByRole('dialog', { name: 'Settings' })
  await dlg.getByRole('button', { name: 'General' }).click()
  await dlg.getByRole('button', { name: /Session logs/ }).click()
  await dlg.getByLabel('Record every session').check()
  await dlg.getByLabel('Log folder').fill(path.join(tmp, 'logs'))
  await dlg.getByLabel('Keep logs for').selectOption('custom')
  await dlg.getByLabel('Days to keep').fill('14')
  await dlg.getByRole('button', { name: 'Save' }).click()
  await expect(dlg.getByRole('status')).toHaveText('Saved')
  await page.keyboard.press('Escape')

  await page.keyboard.press(WIN ? 'ControlOrMeta+Shift+M' : 'ControlOrMeta+T')
  await page.waitForTimeout(1500)
  await page.keyboard.type('echo fuyplex-log-marker')
  await page.keyboard.press('Enter')
  await expect.poll(lastTerminalText, { timeout: 15000 }).toContain('fuyplex-log-marker')

  await page.keyboard.press('ControlOrMeta+Shift+J')
  await expect(page.locator('.tab-title', { hasText: 'Logs' })).toBeVisible()
  const list = page.getByRole('region', { name: 'Session logs' })
  await expect(list).toContainText('not written to for 14 days')
  const item = list.getByRole('button', { name: WIN ? /^Log cmd\.exe/ : /^Log bash/ })
  await expect(item).toBeVisible()
  await item.click()
  const view = page.getByRole('region', { name: 'Log text' })
  await view.getByLabel('Search in log').fill('fuyplex-log-marker')
  await expect(view.getByRole('status')).toContainText('line')
  await expect(view.locator('mark').first()).toHaveText('fuyplex-log-marker')
  await page.screenshot({ path: path.resolve('test-results/screens/logs-tab.png') })

  // Ctrl+Shift+J again focuses the same Logs tab.
  const tabs = await page.locator('.tab-title', { hasText: 'Logs' }).count()
  await page.keyboard.press('ControlOrMeta+Shift+J')
  await expect(page.locator('.tab-title', { hasText: 'Logs' })).toHaveCount(tabs)
})
