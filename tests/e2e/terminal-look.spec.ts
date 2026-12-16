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
import { rows5000, WIN } from '../helpers/sh'

let app: ElectronApplication
let page: Page
let tmp: string

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-e2e-look-'))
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

/** Whole active buffer of the first terminal as text. */
const bufferText = (): Promise<string> =>
  page.evaluate(() => {
    type T = {
      buffer: {
        active: { length: number; getLine(i: number): { translateToString(t: boolean): string } }
      }
    }
    const t = [
      ...(window as unknown as { __fuyplexTerms: Map<string, T> }).__fuyplexTerms.values()
    ][0]
    const b = t.buffer.active
    return Array.from({ length: b.length }, (_, i) => b.getLine(i).translateToString(true)).join(
      '\n'
    )
  })

test('long output keeps every line and no scrollbar is shown', async () => {
  await page.locator('.xterm').first().click()
  // Far beyond xterm's old default of 1000 rows.
  await page.keyboard.type(rows5000)
  await page.keyboard.press('Enter')
  await expect.poll(bufferText, { timeout: 20000 }).toContain('row-5000')
  const text = await bufferText()
  expect(text).toMatch(/^row-1$/m)
  expect(text).toMatch(/^row-2500$/m)

  const shown = await page
    .locator('.terminal-host .xterm-scrollable-element > .scrollbar')
    .evaluateAll((els) => els.filter((e) => getComputedStyle(e).display !== 'none').length)
  expect(shown).toBe(0)
})

test('macOS look: darker background and the bundled Menlo stand-in', async () => {
  const bg = await page
    .locator('.terminal-host')
    .first()
    .evaluate((e) => getComputedStyle(e).backgroundColor)
  expect(bg).toBe('rgb(20, 20, 20)')
  expect(await page.evaluate(() => document.fonts.check("14px 'DejaVu Sans Mono'"))).toBe(true)
})

test('PowerShell 7 leaves folder colours to Fuyplex (file list colours are on)', async () => {
  // PowerShell behaviour: only where pwsh is the shell that actually opened.
  // On Linux/macOS pwsh may be installed (e.g. on CI runners) yet the default
  // tab is bash, so gate on Windows, not merely on pwsh being present.
  const shells = await page.evaluate(() => window.fuyplex.listShells())
  test.skip(!WIN || !shells.some((x) => x.id === 'pwsh'), 'PowerShell 7 is not the active shell')
  await expect(page.locator('.titlebar .tab.active .tab-title')).toHaveText(/pwsh|PowerShell 7/i)
  await page.keyboard.type('"dir=" + $PSStyle.FileInfo.Directory.Replace([string][char]27, "ESC")')
  await page.keyboard.press('Enter')
  // The stock blue block is cleared; Fuyplex paints folder names in the chosen colour.
  await expect.poll(bufferText, { timeout: 10000 }).toMatch(/^dir=$/m)
})

test('screenshot of a directory listing', async () => {
  await page.keyboard.type('clear; Get-ChildItem $env:SystemRoot\\Web')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(1500)
  await page.screenshot({ path: path.resolve('test-results/screens/terminal-look.png') })
})

test('a Sixel image is decoded (no CSP error)', async () => {
  const errors: string[] = []
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  // 10x6 pixel red block in Sixel, printed by PowerShell.
  await page.keyboard.type(
    'Write-Host -NoNewline "$([char]27)Pq#0;2;100;0;0#0!10~-#0!10~$([char]27)\\"; Write-Host " sixel-done"'
  )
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
        const t = [
          ...(window as unknown as { __fuyplexTerms: Map<string, T> }).__fuyplexTerms.values()
        ][0]
        const b = t.buffer.active
        return Array.from({ length: b.length }, (_, i) =>
          b.getLine(i).translateToString(true)
        ).join('\n')
      })
    )
    .toContain('sixel-done')
  await page.waitForTimeout(500)
  expect(errors.filter((e) => /Content Security Policy|WebAssembly/i.test(e))).toEqual([])
})
