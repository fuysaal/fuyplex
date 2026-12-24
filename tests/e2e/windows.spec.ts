import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page
} from '@playwright/test'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

let app: ElectronApplication
let first: Page
let tmp: string
let env: Record<string, string>

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-e2e-'))
  env = { ...process.env, FUYPLEX_USER_DATA: tmp, FUYPLEX_E2E: '1' } as Record<string, string>
  app = await electron.launch({ args: ['.'], env })
  first = await app.firstWindow()
  await first.waitForSelector('.tab-pane.active .xterm')
})

test.afterAll(async () => {
  await app.close()
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
})

const saveHosts = (page: Page, n: number): Promise<void> =>
  page.evaluate(async (count) => {
    for (let i = 0; i < count; i++)
      await window.fuyplex.saveHost({
        protocol: 'ssh',
        name: `cust-${String(i).padStart(2, '0')}`,
        host: '127.0.0.1',
        port: 1,
        username: 'ops',
        group: null,
        auth: 'password',
        keyPath: null,
        secret: 'not-a-real-one'
      } as never)
  }, n)

/** Text of the terminal that has focus. */
const focusedText = (page: Page): Promise<string> =>
  page.evaluate(() => {
    type Buf = { length: number; getLine(i: number): { translateToString(t: boolean): string } }
    const terms = (
      window as unknown as {
        __fuyplexTerms: Map<string, { element?: HTMLElement; buffer: { active: Buf } }>
      }
    ).__fuyplexTerms
    const t = [...terms.values()].find((x) => x.element?.contains(document.activeElement))
    if (!t) return ''
    const b = t.buffer.active
    return Array.from({ length: b.length }, (_, i) => b.getLine(i).translateToString(true)).join(
      '\n'
    )
  })

test('starting Fuyplex again opens a second window; closing it keeps the first', async () => {
  const exe = createRequire(__filename)('electron') as unknown as string
  const opened = app.waitForEvent('window')
  // Playwright starts its own Electron this way too: CI runners have no usable sandbox.
  const args = process.platform === 'linux' ? ['--no-sandbox', '.'] : ['.']
  const again = spawn(exe, args, { env, stdio: 'ignore' })
  const second = await opened
  await new Promise((r) => (again.exitCode === null ? again.once('exit', r) : r(null)))
  await second.waitForSelector('.tab-pane.active .xterm')
  await expect(first.locator('.tab-pane.active .xterm')).toHaveCount(1)

  // Each window types into its own shell only.
  await second.locator('.xterm').first().click()
  await second.keyboard.type('echo only-second')
  await second.keyboard.press('Enter')
  await expect.poll(() => focusedText(second)).toMatch(/\nonly-second/)
  await first.locator('.xterm').first().click()
  expect(await focusedText(first)).not.toContain('only-second')

  // A host saved in one window shows up in the other.
  await second.keyboard.press('ControlOrMeta+B')
  await saveHosts(first, 40)
  await expect(second.locator('.sidebar-total')).toHaveText('40')

  await second.close()
  await first.locator('.xterm').first().click()
  await first.keyboard.type('echo still-here')
  await first.keyboard.press('Enter')
  await expect.poll(() => focusedText(first)).toMatch(/\nstill-here/)
})

test('the menu of the last host in a long list stays inside the window', async () => {
  await first.keyboard.press('ControlOrMeta+B')
  const row = first.locator('.sidebar .host-item').last()
  await row.scrollIntoViewIfNeeded()
  await row.hover()
  await row.locator('button').last().click()
  const box = (await first.locator('.sidebar [role=menu], [role=menu]').first().boundingBox())!
  const height = await first.evaluate(() => window.innerHeight)
  expect(box.y).toBeGreaterThanOrEqual(0)
  expect(box.y + box.height).toBeLessThanOrEqual(height)
  await first.screenshot({ path: test.info().outputPath('menu.png') })
  await first.keyboard.press('Escape')
  await first.keyboard.press('ControlOrMeta+B')
})

test('Ctrl+Enter in the palette opens hosts side by side in one tab', async () => {
  const tabs = await first.locator('.tab-pane').count()
  for (let i = 0; i < 5; i++) {
    await first.keyboard.press('ControlOrMeta+K')
    await first.locator('.palette-input').fill(`cust-0${i}`)
    await first.keyboard.press('ControlOrMeta+Enter')
    await expect(first.locator('.tab-pane.active .xterm')).toHaveCount(i + 2)
  }
  expect(await first.locator('.tab-pane').count()).toBe(tabs)
  await first.screenshot({ path: test.info().outputPath('grid.png') })
})

test('Shift+Enter starts a new line instead of running the command', async () => {
  test.skip(process.platform !== 'win32', 'PowerShell behaviour')
  await first.locator('.xterm').first().click()
  await first.keyboard.type('echo one-')
  await first.keyboard.press('Shift+Enter')
  await first.keyboard.type('echo two-')
  await expect.poll(() => focusedText(first)).toMatch(/>> echo two-/)
  expect(await focusedText(first)).not.toMatch(/\none-/)
  await first.keyboard.press('Enter')
  await expect.poll(() => focusedText(first)).toMatch(/\none-\s*\ntwo-/)
})
