// The screen keeps still: reading back while output runs, and old output after a resize.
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

const WIN = process.platform === 'win32'
let tmp: string
let app: ElectronApplication
let page: Page

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-e2e-screen-'))
  fs.writeFileSync(path.join(tmp, 'settings.json'), JSON.stringify({ restoreSession: false }))
  app = await electron.launch({
    args: ['.'],
    env: { ...process.env, FUYPLEX_USER_DATA: tmp, FUYPLEX_E2E: '1' }
  })
  page = await app.firstWindow()
  await page.waitForSelector('.tab-pane.active .xterm', { timeout: 10000 })
  await page.locator('.tab-pane.active .xterm').click()
})

test.afterAll(async () => {
  await app?.close()
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
})

const view = (): Promise<{ y: number; base: number; top: string; lines: string[] }> =>
  page.evaluate(() => {
    const b = [...window.__fuyplexTerms!.values()].at(-1)!.buffer.active
    const lines: string[] = []
    // Wrapped rows count as the one line they were printed as.
    for (let i = 0; i < b.length; i++) {
      const l = b.getLine(i)!
      if (l.isWrapped && lines.length > 0) lines[lines.length - 1] += l.translateToString(true)
      else lines.push(l.translateToString(true))
    }
    return {
      y: b.viewportY,
      base: b.baseY,
      top: b.getLine(b.viewportY)?.translateToString(true) ?? '',
      lines
    }
  })
const enter = async (line: string): Promise<void> => {
  await page.keyboard.type(line)
  await page.keyboard.press('Enter')
}
const resize = async (dw: number, dh: number): Promise<void> => {
  await app.evaluate(
    ({ BrowserWindow }, d) => {
      const w = BrowserWindow.getAllWindows()[0]
      const b = w.getBounds()
      w.setBounds({ ...b, width: b.width + d.dw, height: b.height + d.dh })
    },
    { dw, dh }
  )
  await page.waitForTimeout(500)
}
const loop = (n: number, text: string, pause = ''): string =>
  WIN
    ? `1..${n} | % { "${text}-$_"${pause ? '; sleep -m 20' : ''} }`
    : `for i in $(seq 1 ${n}); do echo "${text}-$i"; ${pause ? 'sleep 0.02;' : ''} done`

test('scrolled up, the view stays on the same line while output goes on', async () => {
  await enter(loop(300, 'old'))
  await expect
    .poll(async () => (await view()).lines.includes('old-300'), { timeout: 30000 })
    .toBe(true)
  await enter(loop(200, 'new', 'slow'))
  await expect
    .poll(async () => (await view()).lines.includes('new-5'), { timeout: 15000 })
    .toBe(true)
  await page.locator('.tab-pane.active .xterm').hover()
  await page.mouse.wheel(0, -1500)
  await page.waitForTimeout(400)
  const at = await view()
  expect(at.y).toBeLessThan(at.base)
  for (let i = 0; i < 10; i++) {
    await page.waitForTimeout(150)
    expect((await view()).top).toBe(at.top)
  }
  expect((await view()).base).toBeGreaterThan(at.base)
  // Resizing while reading keeps the place too.
  await resize(-160, 0)
  expect((await view()).y).toBeLessThan((await view()).base)
  await resize(160, 0)
  expect((await view()).y).toBeLessThan((await view()).base)
  await expect
    .poll(async () => (await view()).lines.includes('new-200'), { timeout: 30000 })
    .toBe(true)
  // Typing goes back to the prompt.
  await page.keyboard.type('x')
  await expect.poll(async () => (await view()).y === (await view()).base).toBe(true)
  await page.keyboard.press('Backspace')
})

test('old output is whole and in order after narrow, wide, low and high windows', async () => {
  const long = 'w'.repeat(110)
  await enter(loop(150, long))
  const kept = async (): Promise<string[]> =>
    (await view()).lines
      .map((l) => l.trimEnd()) // the console host may pad a line it paints again
      .filter((l) => /^w{110}-\d+$/.test(l))
      .map((l) => l.slice(111))
  const all = Array.from({ length: 150 }, (_, i) => String(i + 1))
  await expect.poll(kept, { timeout: 30000 }).toEqual(all)
  for (const [w, h] of [
    [-300, 0],
    [0, -200],
    [300, 0],
    [0, 200],
    [-200, -150],
    [200, 150],
    // Empty rows below the prompt, then narrower in steps, and back.
    [-90, 0],
    [-90, 0],
    [-120, 0],
    [300, 0]
  ]) {
    await resize(w, h)
    expect(await kept(), `${w} ${h}`).toEqual(all)
  }
  await page.screenshot({ path: test.info().outputPath('resized.png') })
})
