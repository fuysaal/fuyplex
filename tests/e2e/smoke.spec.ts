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
import { openGroup } from '../helpers/settingsGroups'

interface XtermLike {
  buffer: {
    active: {
      length: number
      getLine(i: number): { translateToString(t: boolean): string } | undefined
    }
  }
}

let app: ElectronApplication
let page: Page
let tmp: string

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-e2e-'))
  app = await electron.launch({
    args: ['.'],
    env: { ...process.env, FUYPLEX_USER_DATA: tmp, FUYPLEX_E2E: '1' }
  })
  const t0 = Date.now()
  page = await app.firstWindow()
  await page.waitForSelector('.tab-pane.active .xterm', { timeout: 1500 })
  expect(Date.now() - t0).toBeLessThan(5000)
})

test.afterAll(async () => {
  await app.close()
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
})

const xterms = (): ReturnType<Page['locator']> => page.locator('.tab-pane.active .xterm')

test('flow: echo, splits, close, tabs, exit', async () => {
  await expect(xterms()).toHaveCount(1)
  await page.locator('.xterm').first().click()
  await page.keyboard.type('echo fuyplex-ok')
  await page.keyboard.press('Enter')
  // The WebGL renderer draws to canvas, so read the terminal buffer instead of the DOM.
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const t = [
            ...(
              window as unknown as { __fuyplexTerms: Map<string, XtermLike> }
            ).__fuyplexTerms.values()
          ][0]
          const b = t.buffer.active
          return Array.from({ length: b.length }, (_, i) =>
            b.getLine(i)?.translateToString(true)
          ).join('\n')
        }),
      { timeout: 15000 }
    )
    .toMatch(/^fuyplex-ok$/m)

  await page.keyboard.press('ControlOrMeta+Shift+ArrowRight')
  await expect(xterms()).toHaveCount(2)
  await page.keyboard.press('ControlOrMeta+Shift+ArrowDown')
  await expect(xterms()).toHaveCount(3)
  await page.keyboard.press('ControlOrMeta+W')
  await expect(xterms()).toHaveCount(2)

  await page.keyboard.press('ControlOrMeta+T')
  await expect(page.locator('.tab')).toHaveCount(2)
  await expect(xterms()).toHaveCount(1)
  await page.waitForTimeout(2500)
  await page.keyboard.type('exit')
  await page.keyboard.press('Enter')
  await expect(page.locator('.tab')).toHaveCount(1, { timeout: 15000 })
})

const SDD = path.resolve('test-results/screens')

test('search: Ctrl+F finds text, Enter/Esc behave', async () => {
  await page.locator('.xterm').first().click()
  await page.keyboard.press('ControlOrMeta+F')
  const input = page.locator('.search-input')
  await expect(input).toBeFocused()
  await input.fill('fuyplex-ok')
  await page.keyboard.press('Enter')
  await expect(page.locator('.search-status')).toHaveText('')
  await expect
    .poll(() =>
      page.evaluate(() =>
        [
          ...(
            window as unknown as { __fuyplexTerms: Map<string, { getSelection(): string }> }
          ).__fuyplexTerms.values()
        ][0].getSelection()
      )
    )
    .toBe('fuyplex-ok')
  await input.fill('zzz-nothing-here')
  await expect(page.locator('.search-status')).toHaveText('no matches')
  await page.keyboard.press('Escape')
  await expect(page.locator('.search-bar')).toHaveCount(0)
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.className))
    .toBe('xterm-helper-textarea')
})

test('settings: font size persists across restart; light theme', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-e2e-settings-'))
  const launch = async (): Promise<[ElectronApplication, Page]> => {
    const a = await electron.launch({
      args: ['.'],
      env: { ...process.env, FUYPLEX_USER_DATA: dir, FUYPLEX_E2E: '1' }
    })
    const p = await a.firstWindow()
    await p.waitForSelector('.tab-pane.active .xterm')
    return [a, p]
  }
  const fontSize = (p: Page): Promise<number> =>
    p.evaluate(
      () =>
        [
          ...(
            window as unknown as {
              __fuyplexTerms: Map<string, { options: { fontSize: number } }>
            }
          ).__fuyplexTerms.values()
        ][0].options.fontSize
    )
  let a: ElectronApplication | null = null
  let p: Page
  try {
    ;[a, p] = await launch()
    await p.keyboard.press('ControlOrMeta+,')
    const dlg = p.getByRole('dialog', { name: 'Settings' })
    await expect(dlg).toBeVisible()
    await p.screenshot({ path: path.join(SDD, 'task-10-settings.png') })
    await dlg.getByRole('button', { name: 'Appearance' }).click()
    await openGroup(dlg, 'Font')
    await dlg.getByLabel('Font size').fill('18')
    await dlg.getByRole('combobox', { name: /^Theme/ }).selectOption('light')
    await dlg.getByRole('button', { name: 'Save' }).click()
    await expect(dlg.getByRole('status')).toHaveText('Saved')
    await p.keyboard.press('Escape')
    await expect(dlg).toHaveCount(0)
    await expect.poll(() => fontSize(p)).toBe(18)
    await expect(p.locator('html')).toHaveAttribute('data-theme', 'light')
    await p.waitForTimeout(500)
    await p.screenshot({ path: path.join(SDD, 'task-10-light.png') })
    await a.close()
    ;[a, p] = await launch()
    await expect.poll(() => fontSize(p)).toBe(18)
    await expect(p.locator('html')).toHaveAttribute('data-theme', 'light')
    await a.close()
  } finally {
    // A failed step must not leave the app running: it would lock the folder and hide the error.
    await a?.close().catch(() => {})
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
  }
})
