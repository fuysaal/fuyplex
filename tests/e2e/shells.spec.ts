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
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-e2e-shells-'))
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

test('terminal menu lists installed shells with shortcuts and opens one', async () => {
  test.skip(!WIN, 'Windows only: Command Prompt and PowerShell')
  await page.getByRole('button', { name: 'Choose terminal' }).click()
  const menu = page.getByRole('menu')
  const cmd = menu.getByRole('menuitem', { name: /^Command Prompt/ })
  // Each Windows shell can open as administrator in a tab (admin.spec.ts runs it).
  await expect(
    menu.getByRole('menuitem', { name: 'Open Command Prompt as administrator' })
  ).toBeVisible()
  await expect(
    menu.getByRole('menuitem', { name: /^Open .*PowerShell.* as administrator$/ }).first()
  ).toBeVisible()
  await expect(cmd).toContainText('Ctrl+Shift+M')
  await expect(menu.getByRole('menuitem', { name: /PowerShell/ }).first()).toBeVisible()
  await page.screenshot({ path: path.resolve('test-results/screens/shell-menu.png') })
  await cmd.click()
  await expect(menu).toHaveCount(0)
  await expect.poll(tabTitles).toEqual([expect.stringMatching(/^PowerShell/), 'cmd'])
})

test('Ctrl+Shift+M opens a Command Prompt tab; a split keeps its type', async () => {
  test.skip(!WIN, 'Windows only: Command Prompt')
  await page.locator('.tab-pane.active .xterm').first().click()
  await page.keyboard.press('ControlOrMeta+Shift+M')
  await expect.poll(tabTitles).toEqual([expect.stringMatching(/^PowerShell/), 'cmd', 'cmd'])
  await page.keyboard.press('ControlOrMeta+Shift+ArrowRight')
  await expect(page.locator('.tab-pane.active .xterm')).toHaveCount(2)
  await page.keyboard.type('echo %COMSPEC%')
  await page.keyboard.press('Enter')
  await expect
    .poll(() =>
      page.evaluate(() => {
        type T = {
          buffer: {
            active: {
              length: number
              getLine(i: number): { translateToString(t: boolean): string }
            }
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
    )
    .toContain('\\cmd.exe')
})

test('Linux / macOS: the Shells group lists bash, zsh and fish; zsh reports its exit codes', async () => {
  test.skip(WIN, 'Linux and macOS shells')
  await page.getByRole('button', { name: 'Choose terminal' }).click()
  const menu = page.getByRole('menu')
  const group = menu.getByRole('group', { name: 'Shells' })
  await expect(group).toContainText('Bash')
  await expect(group).toContainText('Zsh')
  await expect(group).toContainText('Fish')
  await page.screenshot({ path: path.resolve('test-results/screens/shell-menu-linux.png') })
  await group.getByRole('menuitem', { name: /Zsh/ }).click()
  await expect.poll(async () => (await tabTitles()).map((t) => t.toLowerCase())).toContain('zsh')
  await page.locator('.tab-pane.active .xterm').first().click()
  await page.waitForTimeout(1500)
  await page.keyboard.type('echo zsh-$((6*7)); false')
  await page.keyboard.press('Enter')
  // Exit codes reach the command timeline through the zsh hooks (OSC 133;D).
  await page.keyboard.press('ControlOrMeta+Shift+Y')
  const tl = page.getByRole('dialog', { name: 'Command timeline' })
  await expect(tl).toBeVisible()
  await expect(tl.locator('.exit-bad').first()).toHaveText('1')
  await page.keyboard.press('Escape')
})
