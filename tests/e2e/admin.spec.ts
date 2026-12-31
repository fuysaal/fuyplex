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

test.beforeEach(async () => {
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

test.afterEach(async () => {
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

/** Return the broker PID proven by the shell ancestry, without printing its one-time token. */
const openAdmin = async (): Promise<number> => {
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
    'powershell -NoProfile -Command "$p=(Get-CimInstance Win32_Process -Filter \\"ProcessId=$PID\\").ParentProcessId; $c=(Get-CimInstance Win32_Process -Filter \\"ProcessId=$p\\").ParentProcessId; Write-Output (\\"fx-admin-pid=\\"+$c)"\r'
  )
  const pidLine = /^fx-admin-pid=(\d+)\s*$/m
  await expect.poll(lastText, { timeout: 20_000 }).toMatch(pidLine)
  const pid = Number(pidLine.exec(await lastText())![1])
  expect(pid).not.toBe(mainPid)
  expect(brokerAlive(pid)).toBe(true)
  return pid
}

/** Only the identified process, and only while it is really the Fuyplex broker. */
function brokerAlive(pid: number): boolean {
  const out = execFileSync('powershell.exe', [
    '-NoProfile',
    '-Command',
    `@(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}" | Where-Object { $_.CommandLine -like '*--fuyplex-admin-broker*' }).Count`
  ]).toString()
  return Number(out.trim() || '0') === 1
}

test('Admin opens Command Prompt in a tab, run by a separate Fuyplex process', async () => {
  await openAdmin()
  await page.screenshot({ path: path.resolve('test-results/screens/admin-tab.png') })
})

test('closing the admin tab ends the broker', async () => {
  const pid = await openAdmin()
  await page.keyboard.press('ControlOrMeta+W')
  await expect.poll(() => brokerAlive(pid), { timeout: 15_000 }).toBe(false)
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
