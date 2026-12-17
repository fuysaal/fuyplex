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
import { openGroup } from '../helpers/settingsGroups'
import { echo } from '../helpers/sh'

let app: ElectronApplication
let page: Page
let tmp: string

const MASTER = 'e2e-master-pass'

async function launch(): Promise<void> {
  app = await electron.launch({
    args: ['.'],
    env: { ...process.env, FUYPLEX_USER_DATA: tmp, FUYPLEX_E2E: '1' }
  })
  page = await app.firstWindow()
}

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-e2e-lock-'))
  await launch()
  await waitForShell(page)
})

test.afterAll(async () => {
  await app?.close()
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
})

const settings = (): ReturnType<Page['locator']> => page.getByRole('dialog', { name: 'Settings' })
const lockScreen = (): ReturnType<Page['locator']> =>
  page.getByRole('dialog', { name: 'Fuyplex is locked' })
const terminalText = (): Promise<string> =>
  page.evaluate(() => {
    type T = {
      buffer: {
        active: { length: number; getLine(i: number): { translateToString(t: boolean): string } }
      }
    }
    const terms = (window as unknown as { __fuyplexTerms: Map<string, T> }).__fuyplexTerms
    return [...terms.values()]
      .map((t) =>
        Array.from({ length: t.buffer.active.length }, (_, i) =>
          t.buffer.active.getLine(i).translateToString(true)
        ).join('\n')
      )
      .join('\n')
  })

test('master password: set it, lock, a wrong password is refused, the right one unlocks', async () => {
  await page.keyboard.press('ControlOrMeta+,')
  await settings().getByRole('button', { name: 'Security' }).click()
  await expect(settings().getByLabel('Master password state')).toHaveText('No master password.')
  await openGroup(settings(), 'Master password')
  await settings().getByLabel('New master password').fill(MASTER)
  await settings().getByLabel('Repeat the master password').fill('different!')
  await expect(settings().getByRole('button', { name: 'Set master password' })).toBeDisabled()
  await settings().getByLabel('Repeat the master password').fill(MASTER)
  await settings().getByRole('button', { name: 'Set master password' }).click()
  await expect(settings().getByLabel('Master password state')).toHaveText(
    'A master password is set.'
  )
  // The secret file holds no password, only a check value.
  const file = fs.readFileSync(path.join(tmp, 'master.json'), 'utf8')
  expect(file).not.toContain(MASTER)
  await page.screenshot({ path: path.resolve('test-results/screens/security.png') })
  await page.keyboard.press('Escape')

  // Ctrl+Alt+L locks; the terminal is covered and does not take keys.
  await page.locator('.tab-pane.active .xterm').first().click()
  await page.keyboard.press('ControlOrMeta+Alt+L')
  await expect(lockScreen()).toBeVisible()
  await page.screenshot({ path: path.resolve('test-results/screens/locked.png') })
  await page.keyboard.type('typed-while-locked')
  // Main refuses work while locked, even if the window asked.
  await expect(page.evaluate(() => window.fuyplex.listHosts())).rejects.toThrow(/LOCKED/)

  await lockScreen().getByLabel('Master password').fill('wrong-password')
  await lockScreen().getByRole('button', { name: 'Unlock' }).click()
  await expect(lockScreen().getByRole('alert')).toHaveText(/Wrong password/)
  await lockScreen().getByLabel('Master password').fill(MASTER)
  await lockScreen().getByRole('button', { name: 'Unlock' }).click()
  await expect(lockScreen()).toHaveCount(0)
  expect(await terminalText()).not.toContain('typed-while-locked')

  // The terminal is still the same session and works.
  await page.locator('.tab-pane.active .xterm').first().click()
  await page.keyboard.type(echo('after-unlock'))
  await page.keyboard.press('Enter')
  await expect.poll(terminalText, { timeout: 15000 }).toContain('after-unlock')
})

test('a restart starts locked and opens no terminal until unlocked', async () => {
  await app.close()
  await launch()
  await expect(lockScreen()).toBeVisible()
  await expect(page.locator('.xterm')).toHaveCount(0)
  await lockScreen().getByLabel('Master password').fill(MASTER)
  await page.keyboard.press('Enter')
  await expect(lockScreen()).toHaveCount(0)
  await waitForShell(page)
})

test('removing the master password turns the lock off again', async () => {
  await page.keyboard.press('ControlOrMeta+,')
  await settings().getByRole('button', { name: 'Security' }).click()
  await openGroup(settings(), 'Master password')
  await settings().getByLabel('Current master password').fill(MASTER)
  await settings().getByRole('button', { name: 'Remove master password' }).click()
  await expect(settings().getByLabel('Master password state')).toHaveText('No master password.')
  expect(fs.existsSync(path.join(tmp, 'master.json'))).toBe(false)
  await page.keyboard.press('Escape')
  // Nothing is configured now: Ctrl+Alt+L does not lock.
  await page.keyboard.press('ControlOrMeta+Alt+L')
  await page.waitForTimeout(500)
  await expect(lockScreen()).toHaveCount(0)
})
