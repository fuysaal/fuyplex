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
let page: Page
let tmp: string
const win = process.platform === 'win32'
const file = (): string => path.join(tmp, 'session-history.bin')

/** Text of the terminals of the tab in front. */
const text = (): Promise<string> =>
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

const PROMPT = /(ps [a-z]:\\.*>|[$%#])$/i
const atPrompt = (): Promise<void> => expect.poll(text, { timeout: 30_000 }).toMatch(PROMPT)
const count = (s: string, part: string): number => s.split(part).length - 1
const numbers = (s: string): number[] => [...s.matchAll(/^n(\d+)$/gm)].map((m) => Number(m[1]))
const upTo = (n: number): number[] => Array.from({ length: n }, (_, i) => i + 1)

async function launch(): Promise<void> {
  const env = { ...process.env, FUYPLEX_USER_DATA: tmp, FUYPLEX_E2E: '1' } as Record<string, string>
  app = await electron.launch({ args: ['.'], env })
  page = await app.firstWindow()
  await page.waitForSelector('.tab-pane.active .xterm')
  await atPrompt()
}

const run = async (line: string): Promise<void> => {
  await page.keyboard.type(line)
  await page.keyboard.press('Enter')
}

const settings = (s: object): void =>
  fs.writeFileSync(path.join(tmp, 'settings.json'), JSON.stringify(s))

test.beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-e2e-history-'))
  settings({ globalHotkeyEnabled: false })
})

test.afterEach(async () => {
  await app.close().catch(() => undefined)
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
})

test('what a terminal showed comes back after a restart, encrypted on disk', async () => {
  await launch()
  await run(win ? '1..120 | % { "n$_" }' : 'for i in $(seq 120); do echo n$i; done')
  await expect.poll(async () => numbers(await text()), { timeout: 20_000 }).toEqual(upTo(120))
  await atPrompt()
  await app.close()

  expect(fs.existsSync(file())).toBe(true)
  const raw = fs.readFileSync(file())
  expect(raw.includes('n119')).toBe(false)
  expect(raw.includes(Buffer.from('n119', 'utf16le'))).toBe(false)

  await launch()
  await expect.poll(text).toContain('[fuyplex] restored from the last run')
  expect(numbers(await text())).toEqual(upTo(120))
  await page.screenshot({ path: test.info().outputPath('restored.png') })

  // The new shell goes on below it, also after the window changed size.
  await run('echo be""low')
  await expect.poll(text).toMatch(/^below$/m)
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0]
    const [x, y] = w.getSize()
    w.setSize(x - 200, y - 150)
  })
  await page.waitForTimeout(1500)
  await run('echo af""ter')
  await expect.poll(text).toMatch(/^after$/m)
  const now = await text()
  expect(numbers(now)).toEqual(upTo(120))
  expect(now.indexOf('n120')).toBeLessThan(now.indexOf('restored from'))
  expect(now.indexOf('restored from')).toBeLessThan(now.search(/^below$/m))
  expect(now.search(/^below$/m)).toBeLessThan(now.search(/^after$/m))
  await page.screenshot({ path: test.info().outputPath('after.png') })
})

test('an unused terminal does not pile up prompts and markers', async () => {
  await launch()
  await run('echo on""ce')
  await expect.poll(text).toMatch(/^once$/m)
  await atPrompt()
  for (let i = 0; i < 3; i++) {
    await app.close()
    await launch()
  }
  const now = await text()
  expect(count(now, 'restored from the last run')).toBe(1)
  expect([...now.matchAll(/^once$/gm)]).toHaveLength(1)
})

test('clearing the terminal also forgets the restored text', async () => {
  await launch()
  await run('echo se""cret')
  await expect.poll(text).toMatch(/^secret$/m)
  await app.close()
  await launch()
  await expect.poll(text).toMatch(/^secret$/m)
  await run(win ? 'cls' : 'clear')
  await expect.poll(text).not.toMatch(/^secret$/m)
  await app.close()
  await launch()
  expect(await text()).not.toMatch(/^secret$/m)
})

test('switched off: nothing is written and an old file goes away', async () => {
  settings({ globalHotkeyEnabled: false, restoreHistory: false })
  fs.writeFileSync(file(), 'old')
  await launch()
  await run('echo no""thing')
  await expect.poll(text).toMatch(/^nothing$/m)
  await app.close()
  expect(fs.existsSync(file())).toBe(false)
  await launch()
  expect(await text()).not.toMatch(/^nothing$/m)
})
