// Administrator tab: the Admin button starts Fuyplex's broker and the shell runs inside
// the tab. UAC needs a person, so FUYPLEX_TEST_ADMIN_NO_UAC starts the broker without
// it; everything else (the second Fuyplex process, the pipe, the token) is the real path.
import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page
} from '@playwright/test'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { waitForShell } from '../helpers/shellReady'
import { WIN } from '../helpers/sh'

let app: ElectronApplication
let page: Page
let tmp: string

test.skip(!WIN, 'Windows administrator terminals')

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-e2e-admin-'))
  app = await electron.launch({
    args: ['.'],
    env: {
      ...process.env,
      FUYPLEX_USER_DATA: tmp,
      FUYPLEX_E2E: '1',
      FUYPLEX_TEST_ADMIN_NO_UAC: '1'
    }
  })
  page = await app.firstWindow()
  await waitForShell(page)
})

test.afterAll(async () => {
  await app.close()
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
})

/** Text of the most recent terminal. */
const lastText = (): Promise<string> =>
  page.evaluate(() => {
    type T = {
      buffer: {
        active: { length: number; getLine(i: number): { translateToString(t: boolean): string } }
      }
    }
    const t = [
      ...(window as unknown as { __fuyplexTerms: Map<string, T> }).__fuyplexTerms.values()
    ].at(-1)
    if (!t) return ''
    const b = t.buffer.active
    return Array.from({ length: b.length }, (_, i) => b.getLine(i).translateToString(true)).join(
      '\n'
    )
  })

test('Admin opens Command Prompt in a tab, run by a separate Fuyplex process', async () => {
  await page.getByRole('button', { name: 'Choose terminal' }).click()
  await page.getByRole('menuitem', { name: 'Open Command Prompt as administrator' }).click()
  const tab = page.locator('.titlebar .tab').last()
  await expect(tab.getByLabel('Administrator')).toHaveText('ADMIN')
  await expect(tab.locator('.tab-title')).toHaveText(/\(Admin\)$/)
  await expect.poll(lastText, { timeout: 30_000 }).toMatch(/>\s*$/m)
  await page.locator('.tab-pane.active .xterm').first().click()
  await page.keyboard.type('echo fx-admin-%COMSPEC%\r')
  await expect
    .poll(lastText, { timeout: 15_000 })
    .toContain('fx-admin-C:\\WINDOWS\\system32\\cmd.exe')
  // The shell's parent is the broker, not this Fuyplex.
  const mainPid = await app.evaluate(() => process.pid)
  await page.keyboard.type(
    'powershell -NoProfile -Command "$p=(Get-CimInstance Win32_Process -Filter \\"ProcessId=$PID\\").ParentProcessId; $c=(Get-CimInstance Win32_Process -Filter \\"ProcessId=$p\\").ParentProcessId; (Get-CimInstance Win32_Process -Filter \\"ProcessId=$c\\").CommandLine"\r'
  )
  await expect.poll(lastText, { timeout: 20_000 }).toContain('--fuyplex-admin-broker')
  expect(await lastText()).not.toContain(`ProcessId=${mainPid}`)
  await page.screenshot({ path: path.resolve('test-results/screens/admin-tab.png') })
})

test('closing the admin tab ends the broker', async () => {
  // Only the broker of this app: its pipe name is in the admin tab's own text.
  const pipe = /fuyplex-admin-[0-9a-f]{32}/.exec(await lastText())?.[0]
  expect(pipe).toBeTruthy()
  const brokers = async (): Promise<number> => {
    const out = execFileSync('powershell.exe', [
      '-NoProfile',
      '-Command',
      `@(Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*${pipe}*' -and $_.Name -ne 'powershell.exe' }).Count`
    ]).toString()
    return Number(out.trim() || '0')
  }
  expect(await brokers()).toBeGreaterThan(0)
  await page.keyboard.press('ControlOrMeta+W')
  await expect.poll(brokers, { timeout: 15_000 }).toBe(0)
})

test('No at the UAC prompt closes the tab with a notice', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-e2e-admin-no-'))
  const other = await electron.launch({
    args: ['.'],
    env: {
      ...process.env,
      FUYPLEX_USER_DATA: dir,
      FUYPLEX_E2E: '1',
      FUYPLEX_TEST_ADMIN_NO_UAC: 'decline'
    }
  })
  try {
    const p = await other.firstWindow()
    await waitForShell(p)
    await p.getByRole('button', { name: 'Choose terminal' }).click()
    await p.getByRole('menuitem', { name: 'Open Command Prompt as administrator' }).click()
    await expect(p.getByText('Administrator terminal cancelled')).toBeVisible()
    await p.screenshot({ path: path.resolve('test-results/screens/admin-declined.png') })
    await expect(p.locator('.titlebar .tab')).toHaveCount(1)
  } finally {
    await other.close()
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
  }
})
