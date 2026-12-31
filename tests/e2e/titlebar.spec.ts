import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page
} from '@playwright/test'
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import { openGroup } from '../helpers/settingsGroups'

let app: ElectronApplication
let page: Page
let tmp: string

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-e2e-'))
  app = await electron.launch({
    args: ['.'],
    env: { ...process.env, FUYPLEX_USER_DATA: tmp, FUYPLEX_E2E: '1' }
  })
  page = await app.firstWindow()
  await page.waitForSelector('.tab-pane.active .xterm')
})

test.afterAll(async () => {
  await app.close()
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
})

const box = (): ReturnType<Page['locator']> =>
  page.locator('.titlebar').getByRole('button', { name: 'Command palette' })

test('no search box by default; Ctrl+K opens the palette in the middle', async () => {
  await expect(box()).toHaveCount(0)
  await page.locator('.tab-pane.active .xterm').click()
  await page.keyboard.press('ControlOrMeta+k')
  const dlg = page.getByRole('dialog', { name: 'Quick connect' })
  await expect(dlg).toBeVisible()
  const r = (await dlg.boundingBox())!
  const vh = await page.evaluate(() => window.innerHeight)
  const vw = await page.evaluate(() => window.innerWidth)
  expect(Math.abs(r.x + r.width / 2 - vw / 2)).toBeLessThan(4)
  expect(r.y).toBeGreaterThan(vh * 0.2)
  expect(r.y).toBeLessThan(vh * 0.5)
  await page.keyboard.press('Escape')
  await expect(dlg).toBeHidden()
})

test('Settings > Appearance can show the search box; it opens the palette', async () => {
  await page.locator('.titlebar').getByRole('button', { name: 'Settings' }).click()
  const s = page.getByRole('dialog', { name: 'Settings' })
  await s.getByRole('button', { name: 'Appearance' }).click()
  await openGroup(s, 'Window and memory')
  await s.getByLabel('Show a search box in the title bar').check()
  await s.getByRole('button', { name: 'Save' }).click()
  await page.keyboard.press('Escape')
  await expect(box()).toBeVisible()
  await box().click()
  await expect(page.getByRole('dialog', { name: 'Quick connect' })).toBeVisible()
  await page.keyboard.press('Escape')
})

test('Settings > Reset to defaults loads the defaults; Save applies them', async () => {
  await page.locator('.titlebar').getByRole('button', { name: 'Settings' }).click()
  const s = page.getByRole('dialog', { name: 'Settings' })
  await s.getByRole('button', { name: 'Appearance' }).click()
  await openGroup(s, 'Window and memory')
  await expect(s.getByLabel('Show a search box in the title bar')).toBeChecked()
  await s.getByRole('button', { name: 'Reset to defaults…' }).click()
  await page.getByRole('button', { name: 'Load defaults' }).click()
  await expect(s.getByText('Defaults loaded — press Save to apply.')).toBeVisible()
  await openGroup(s, 'Window and memory')
  await expect(s.getByLabel('Show a search box in the title bar')).not.toBeChecked()
  await s.getByRole('button', { name: 'Save' }).click()
  await page.keyboard.press('Escape')
  await expect(box()).toHaveCount(0)
})

test('many tabs scroll in the bar; "+", settings and window buttons keep their place', async () => {
  const tabs = page.locator('.tabs [data-tab]')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(900, 600))
  for (let n = await tabs.count(); n < 15; n++) {
    await page.locator('.titlebar').getByRole('button', { name: 'New tab', exact: true }).click()
    await expect(tabs).toHaveCount(n + 1)
  }
  const bar = page.locator('.titlebar')
  const add = (await bar.getByRole('button', { name: 'New tab', exact: true }).boundingBox())!
  const gear = (await bar.getByRole('button', { name: 'Settings' }).boundingBox())!
  const controls = (await page.locator('.controls').boundingBox())!
  const width = await page.evaluate(() => window.innerWidth)
  expect(add.x + add.width).toBeLessThanOrEqual(gear.x)
  expect(controls.x + controls.width).toBeLessThanOrEqual(width + 1)

  // The active tab is in sight, at the end and at the start.
  const inSight = async (): Promise<boolean> => {
    const tab = (await page.locator('.tabs .tab.active').boundingBox())!
    const strip = (await page.locator('.tab-strip').boundingBox())!
    return tab.x >= strip.x - 1 && tab.x + tab.width <= strip.x + strip.width + 1
  }
  await expect.poll(inSight).toBe(true)
  if (process.platform === 'win32') {
    // Chromium can report no-drag rectangles outside the scroll viewport.
    const brand = (await page.locator('.brand').boundingBox())!
    const [handle, point] = await app.evaluate(({ BrowserWindow, screen }, rect) => {
      const win = BrowserWindow.getAllWindows()[0]
      const { x, y } = win.getContentBounds()
      const p = screen.dipToScreenPoint({
        x: Math.round(x + rect.x + rect.width / 2),
        y: Math.round(y + rect.y + rect.height / 2)
      })
      return [Number(win.getNativeWindowHandle().readBigUInt64LE()), (p.y << 16) | (p.x & 65535)]
    }, brand)
    const hit = execFileSync('powershell.exe', [
      '-NoProfile',
      '-Command',
      `Add-Type -Name Hit -Namespace Test -MemberDefinition '[DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr hwnd, int msg, IntPtr w, IntPtr l);'
       [Test.Hit]::SendMessage([IntPtr]${handle}, 132, [IntPtr]::Zero, [IntPtr]${point}).ToInt32()`
    ])
    expect(hit.toString().trim()).toBe('2') // HTCAPTION
  }
  await page.screenshot({ path: 'test-results/many-tabs.png' })
  await page.locator('.tab-strip').hover()
  await page.mouse.wheel(0, -5000)
  await expect.poll(() => page.locator('.tab-strip').evaluate((e) => e.scrollLeft)).toBe(0)
  await tabs.first().click()
  await expect(tabs.first()).toHaveClass(/active/)
  await expect.poll(inSight).toBe(true)

  // The terminal chooser opens whole, below the bar.
  await bar.locator('.shell-menu-button').click()
  const menu = page.locator('.shell-menu')
  await expect(menu).toBeVisible()
  await menu.locator('button').last().hover()
  await page.screenshot({ path: 'test-results/many-tabs-menu.png' })
  const m = (await menu.boundingBox())!
  expect(m.x + m.width).toBeLessThanOrEqual(width)
  // A menu past the edge used to push the whole window sideways.
  expect((await page.locator('.titlebar').boundingBox())!.x).toBe(0)
  await page.keyboard.press('Escape')
})
