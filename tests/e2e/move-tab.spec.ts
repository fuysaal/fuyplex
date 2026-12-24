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

let app: ElectronApplication
let first: Page
let tmp: string
const win = process.platform === 'win32'

test.beforeEach(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-e2e-'))
  const env = { ...process.env, FUYPLEX_USER_DATA: tmp, FUYPLEX_E2E: '1' } as Record<string, string>
  app = await electron.launch({ args: ['.'], env })
  first = await app.firstWindow()
  await first.waitForSelector('.tab-pane.active .xterm')
  await atPrompt(first)
})

test.afterEach(async () => {
  await app.close()
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
})

/** Text of the terminals of the tab in front. */
const text = (page: Page): Promise<string> =>
  page.evaluate(() => {
    type Buf = { length: number; getLine(i: number): { translateToString(t: boolean): string } }
    const terms = (
      window as unknown as {
        __fuyplexTerms: Map<string, { element?: HTMLElement; buffer: { active: Buf } }>
      }
    ).__fuyplexTerms
    return [...terms.values()]
      .filter((x) => x.element?.closest('.tab-pane.active'))
      .map((t) => {
        const b = t.buffer.active
        return Array.from({ length: b.length }, (_, i) => b.getLine(i).translateToString(true))
          .join('\n')
          .trimEnd()
      })
      .join('\n=====\n')
  })

const atPrompt = (page: Page): Promise<void> =>
  expect.poll(() => text(page), { timeout: 30_000 }).toMatch(/(ps [a-z]:\\.*>|[$%#])$/i)

const run = async (page: Page, line: string): Promise<void> => {
  await page.keyboard.type(line)
  await page.keyboard.press('Enter')
}

/** Drags the tab in front to a point in the page's own coordinates. */
const dragTab = async (page: Page, x: number, y: number, shot?: string): Promise<void> => {
  const box = (await page.locator('.tabs .tab.active').boundingBox())!
  await page.mouse.move(box.x + 30, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + 60, box.y + box.height / 2, { steps: 3 })
  await page.mouse.move(x, y, { steps: 8 })
  if (shot) await page.screenshot({ path: test.info().outputPath(shot) })
  await page.mouse.up()
}

const numbers = (s: string): number[] => [...s.matchAll(/^n(\d+)$/gm)].map((m) => Number(m[1]))

test('a tab dragged off the bar goes on in a new window, and joins another one again', async () => {
  await first.keyboard.press('ControlOrMeta+T')
  await expect(first.locator('.tabs [data-tab]')).toHaveCount(2)
  await atPrompt(first)
  await run(first, win ? '$keep = "still"+"-here"' : 'keep="still""-here"')
  await run(
    first,
    win
      ? '1..60 | % { "n$_"; Start-Sleep -Milliseconds 60 }'
      : 'for i in $(seq 60); do echo n$i; sleep 0.06; done'
  )
  await expect.poll(async () => numbers(await text(first)).length).toBeGreaterThan(3)

  const opened = app.waitForEvent('window')
  await dragTab(first, 500, 400, 'away.png')
  const second = await opened
  await second.waitForSelector('.tab-pane.active .xterm')
  await expect(first.locator('.tabs [data-tab]')).toHaveCount(1)
  // The command kept running: nothing is missing and nothing came twice.
  const all = Array.from({ length: 60 }, (_, i) => i + 1)
  await expect.poll(async () => numbers(await text(second)), { timeout: 20_000 }).toEqual(all)
  await atPrompt(second)
  await second.locator('.tab-pane.active .xterm').click()
  await run(second, 'echo "$keep"')
  await expect.poll(() => text(second)).toMatch(/\nstill-here/)
  await second.screenshot({ path: test.info().outputPath('new-window.png') })

  // Its only tab dropped on the first window's bar joins that window; the empty one closes.
  // On a small screen (the macOS runner) both windows got the same place: show the bar below.
  const under = await app.browserWindow(second)
  const top = await first.evaluate(() => window.screenY)
  await under.evaluate((w, y) => w.setPosition(w.getPosition()[0], y), top + 150)
  await expect.poll(() => second.evaluate(() => window.screenY)).toBeGreaterThan(top + 100)
  const [a, b] = await Promise.all(
    [first, second].map((p) => p.evaluate(() => ({ x: window.screenX, y: window.screenY })))
  )
  const closed = second.waitForEvent('close')
  await dragTab(second, a.x - b.x + 400, a.y - b.y + 20).catch(() => {})
  await closed
  await expect(first.locator('.tabs [data-tab]')).toHaveCount(2)
  await expect.poll(async () => numbers(await text(first))).toEqual(all)
  await first.locator('.tab-pane.active .xterm').click()
  await run(first, 'echo "again-$keep"')
  await expect.poll(() => text(first)).toMatch(/\nagain-still-here/)
})

test('split panes and a full-screen program move from the palette', async () => {
  await first.keyboard.press('ControlOrMeta+T')
  await expect(first.locator('.tabs [data-tab]')).toHaveCount(2)
  await atPrompt(first)
  await run(first, 'echo before-full')
  await run(
    first,
    win
      ? '$e=[char]27; Write-Host -NoNewline "$e[?1049h$e[2J$e[5;10H$e[31mFULL$e[0m"; $null=Read-Host; Write-Host -NoNewline "$e[?1049l"; "left-full"'
      : `printf '\\033[?1049h\\033[2J\\033[5;10H\\033[31mFULL\\033[0m'; read _; printf '\\033[?1049l'; echo left-full`
  )
  await expect.poll(() => text(first)).toMatch(/^ {9}FULL/m)
  await first.keyboard.press('ControlOrMeta+Shift+ArrowRight')
  await expect(first.locator('.tab-pane.active .xterm')).toHaveCount(2)
  await expect.poll(() => text(first), { timeout: 30_000 }).toMatch(/=====[^]*(>|[$%#])$/)

  const opened = app.waitForEvent('window')
  await first.keyboard.press('ControlOrMeta+K')
  await first.locator('.palette-input').fill('Move tab to new window')
  await first.keyboard.press('Enter')
  const second = await opened
  await expect(second.locator('.tab-pane.active .xterm')).toHaveCount(2)
  await expect.poll(() => text(second)).toMatch(/^ {9}FULL/m)
  expect(await text(second)).not.toContain('before-full')
  await second.screenshot({ path: test.info().outputPath('full.png') })
  await second.locator('.tab-pane.active .xterm').first().click()
  await second.keyboard.press('Enter')
  await expect.poll(() => text(second)).toMatch(/before-full[^]*\nleft-full/)
  await expect(first.locator('.tabs [data-tab]')).toHaveCount(1)
})
