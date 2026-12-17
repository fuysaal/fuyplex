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
import { echo, forever, foreverRe, sum } from '../helpers/sh'

let app: ElectronApplication
let page: Page
let tmp: string

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-e2e-keys-'))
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

const visibleXterms = (): ReturnType<Page['locator']> =>
  page.locator('.tab-pane.active .xterm:visible')

/** Text of every terminal buffer, joined (the WebGL renderer draws to canvas). */
const allText = (): Promise<string> =>
  page.evaluate(() => {
    type T = {
      buffer: {
        active: {
          length: number
          getLine(i: number): { translateToString(t: boolean): string } | undefined
        }
      }
    }
    const terms = [
      ...(window as unknown as { __fuyplexTerms: Map<string, T> }).__fuyplexTerms.values()
    ]
    return terms
      .map((t) => {
        const b = t.buffer.active
        return Array.from({ length: b.length }, (_, i) =>
          b.getLine(i)?.translateToString(true)
        ).join('\n')
      })
      .join('\n')
  })

const isFullScreen = (): Promise<boolean> =>
  app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isFullScreen())

test('Alt+Enter toggles full screen', async () => {
  await page.locator('.xterm').first().click()
  await page.keyboard.press('Alt+Enter')
  await expect.poll(isFullScreen).toBe(true)
  // kiosk view: the app title bar is hidden while full screen
  await expect(page.locator('.titlebar')).toBeHidden()
  await page.keyboard.press('Alt+Enter')
  await expect.poll(isFullScreen).toBe(false)
  await expect(page.locator('.titlebar')).toBeVisible()
})

test('Ctrl+Alt+Enter zooms the focused pane and restores', async () => {
  await page.keyboard.press('ControlOrMeta+Shift+ArrowRight')
  await expect(visibleXterms()).toHaveCount(2)
  await page.keyboard.press('ControlOrMeta+Alt+Enter')
  await expect(visibleXterms()).toHaveCount(1)
  await expect(page.locator('.tab.active .tab-badge')).toHaveAttribute('aria-label', 'Zoomed')
  // Both panes stay mounted (sessions alive).
  await expect(page.locator('.tab-pane.active .xterm')).toHaveCount(2)
  await page.keyboard.press('ControlOrMeta+Alt+Enter')
  await expect(visibleXterms()).toHaveCount(2)
  await expect(page.locator('.tab-badge')).toHaveCount(0)
})

test('Ctrl+C with no selection interrupts the running program', async () => {
  await page.waitForTimeout(2000) // let the new pane's shell start
  await page.keyboard.type(forever)
  await page.keyboard.press('Enter')
  await expect.poll(allText, { timeout: 20000 }).toMatch(foreverRe)
  await page.evaluate(() =>
    (
      window as unknown as { __fuyplexTerms: Map<string, { clearSelection(): void }> }
    ).__fuyplexTerms.forEach((t) => t.clearSelection())
  )
  await page.keyboard.press('Control+C')
  await page.waitForTimeout(1000)
  await page.keyboard.type('echo after-int')
  await page.keyboard.press('Enter')
  await expect.poll(allText, { timeout: 15000 }).toMatch(/^after-int$/m)
})

test('Ctrl+C with a selection copies it', async () => {
  await app.evaluate(({ clipboard }) => clipboard.writeText(''))
  await page.evaluate(() =>
    (
      window as unknown as { __fuyplexTerms: Map<string, { selectAll(): void }> }
    ).__fuyplexTerms.forEach((t) => t.selectAll())
  )
  await page.keyboard.press('ControlOrMeta+C')
  await expect
    .poll(() => app.evaluate(({ clipboard }) => clipboard.readText()))
    .toContain('after-int')
  // Copy consumes the selection of the focused terminal, so the next Ctrl+C is ^C again.
  const selected = await page.evaluate(() => {
    type T = { element?: HTMLElement; hasSelection(): boolean }
    const terms = [
      ...(window as unknown as { __fuyplexTerms: Map<string, T> }).__fuyplexTerms.values()
    ]
    return terms.find((t) => t.element?.contains(document.activeElement))?.hasSelection()
  })
  expect(selected).toBe(false) // undefined would mean no focused terminal
})

test('F2 renames the active tab inline', async () => {
  await page.keyboard.press('F2')
  const input = page.locator('.tab-rename')
  await expect(input).toBeFocused()
  await input.fill('  build box  ')
  await page.keyboard.press('Enter')
  await expect(page.locator('.tab.active .tab-title')).toHaveText('build box')
  await page.keyboard.press('F2')
  await page.locator('.tab-rename').fill('discarded')
  await page.keyboard.press('Escape')
  await expect(page.locator('.tab.active .tab-title')).toHaveText('build box')
})

test('Enter that saves a tab name does not reach the terminal', async () => {
  await visibleXterms().first().click()
  // Typed but not run: only a leaked Enter would print the sum.
  await page.keyboard.type(echo(`leak-${sum(40, 2)}-x`))
  await page.keyboard.press('F2')
  await page.locator('.tab-rename').fill('no leak')
  await page.keyboard.press('Enter')
  await expect(page.locator('.tab.active .tab-title')).toHaveText('no leak')
  await page.waitForTimeout(1500)
  expect((await allText()).toLowerCase()).not.toContain('leak-42-x')
  await page.keyboard.press('Control+C') // drop the typed line
})

test('leaving the tab name field saves it; Escape still cancels', async () => {
  await page.keyboard.press('F2')
  await page.locator('.tab-rename').fill('saved on blur')
  await visibleXterms().first().click()
  await expect(page.locator('.tab.active .tab-title')).toHaveText('saved on blur')
  await page.keyboard.press('F2')
  await page.locator('.tab-rename').fill('discarded again')
  await page.keyboard.press('Escape')
  await expect(page.locator('.tab.active .tab-title')).toHaveText('saved on blur')
})
