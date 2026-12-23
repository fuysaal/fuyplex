// Moving between commands, selecting the output of one, Ctrl+click on a file path, the
// question before a risky paste, and the readability settings.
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
import { WIN } from '../helpers/sh'
import { openGroup } from '../helpers/settingsGroups'

type Term = {
  cols: number
  rows: number
  options: { minimumContrastRatio: number; screenReaderMode: boolean }
  buffer: {
    active: {
      viewportY: number
      baseY: number
      length: number
      getLine(i: number): { translateToString(t: boolean): string } | undefined
    }
  }
  getSelection(): string
}
type W = { __fuyplexTerms: Map<string, Term> }

let app: ElectronApplication
let page: Page
let tmp: string
const shot = (n: string): string => path.resolve(`test-results/screens/${n}.png`)

test.skip(!WIN, 'Windows only: PowerShell')

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-e2e-'))
  fs.writeFileSync(path.join(tmp, 'settings.json'), JSON.stringify({ restoreSession: false }))
  fs.mkdirSync(path.join(tmp, 'work', 'sub'), { recursive: true })
  fs.writeFileSync(path.join(tmp, 'work', 'sub', 'file.txt'), 'x')
  app = await electron.launch({
    args: ['.'],
    env: { ...process.env, FUYPLEX_USER_DATA: tmp, FUYPLEX_E2E: '1' }
  })
  page = await app.firstWindow()
  await waitForShell(page)
  await page.locator('.tab-pane.active .xterm').click()
})

test.afterAll(async () => {
  await app?.close()
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
})

/** Screen rows of the first terminal. */
const screen = (): Promise<string[]> =>
  page.evaluate(() => {
    const t = [...(window as unknown as W).__fuyplexTerms.values()][0]
    const b = t.buffer.active
    return Array.from(
      { length: t.rows },
      (_, i) => b.getLine(b.viewportY + i)?.translateToString(true) ?? ''
    )
  })
const selection = (): Promise<string> =>
  page.evaluate(() => [...(window as unknown as W).__fuyplexTerms.values()][0].getSelection())
const run = async (cmd: string, done: RegExp): Promise<void> => {
  await page.keyboard.type(cmd)
  await page.keyboard.press('Enter')
  await expect.poll(async () => (await screen()).join('\n'), { timeout: 20000 }).toMatch(done)
}

test('Ctrl+Up / Ctrl+Down move between commands; the output of one can be selected', async () => {
  await run('1..60 | % { "first-$_" }', /first-60\s+PS /)
  await run('1..60 | % { "second-$_" }', /second-60\s+PS /)

  await page.keyboard.press('Control+ArrowUp')
  await expect.poll(async () => (await screen())[0]).toContain('"second-$_"')
  await expect(page.locator('.command-jump')).toHaveCount(1)
  await page.screenshot({ path: shot('command-jump') })
  await page.keyboard.press('Control+ArrowUp')
  await expect.poll(async () => (await screen())[0]).toContain('"first-$_"')

  await page.keyboard.press('Control+Alt+Shift+ArrowUp')
  const lines = (await selection()).trim().split(/\r?\n/)
  expect(lines).toHaveLength(60)
  expect(lines[0]).toBe('first-1')
  expect(lines[59]).toBe('first-60')
  await page.screenshot({ path: shot('command-output') })

  await page.keyboard.press('Control+ArrowDown')
  await expect.poll(async () => (await screen())[0]).toContain('"second-$_"')
  await page.keyboard.press('Control+ArrowDown')
  await expect.poll(async () => (await screen()).join('\n')).toMatch(/second-60\s+PS /)
})

test('Ctrl+click on a path shows the file in its folder; a missing one says so', async () => {
  await app.evaluate(({ shell }) => {
    const g = globalThis as unknown as { shown: string[] }
    g.shown = []
    shell.showItemInFolder = (p) => void g.shown.push(p)
  })
  const shown = (): Promise<string[]> =>
    app.evaluate(() => (globalThis as unknown as { shown: string[] }).shown)
  await run(`cd "${path.join(tmp, 'work')}"; cls`, /work>/)
  await run('"at sub/file.txt:3:1"; "at sub/gone.txt:3:1"', /at sub\/gone\.txt:3:1\s+PS /)

  const click = async (text: string): Promise<void> => {
    const row = (await screen()).findIndex((l) => l.startsWith(text))
    const box = (await page.locator('.tab-pane.active .xterm-screen').boundingBox())!
    const { cols, rows } = await page.evaluate(() => {
      const t = [...(window as unknown as W).__fuyplexTerms.values()][0]
      return { cols: t.cols, rows: t.rows }
    })
    const x = box.x + (box.width / cols) * 6.5
    const y = box.y + (box.height / rows) * (row + 0.5)
    await page.mouse.move(x + 5, y)
    await page.mouse.move(x, y)
    await page.waitForTimeout(200)
    await page.keyboard.down('Control')
    await page.mouse.click(x, y)
    await page.keyboard.up('Control')
  }
  await click('at sub/file')
  await expect
    .poll(shown)
    .toEqual([fs.realpathSync.native(path.join(tmp, 'work', 'sub', 'file.txt'))])
  await click('at sub/gone')
  await expect(page.getByText(/Not found on this computer/)).toBeVisible()
  await page.screenshot({ path: shot('path-missing') })
  expect(await shown()).toHaveLength(1)
})

test('one risky line asks before it is pasted, an ordinary one does not', async () => {
  const paste = async (text: string): Promise<void> => {
    await app.evaluate(({ clipboard }, t) => clipboard.writeText(t), text)
    await page.keyboard.press('Control+V')
  }
  const ask = page.getByRole('dialog', { name: 'Paste confirmation' })
  await paste('rm -rf ./nothing-here')
  await expect(ask).toBeVisible()
  await expect(ask).toContainText('It deletes files without asking.')
  // The setting it would turn off is the one for several lines: a risk always asks.
  await expect(ask.getByText('Do not ask again')).toHaveCount(0)
  await page.waitForTimeout(300)
  await page.screenshot({ path: shot('paste-risk') })
  await page.keyboard.press('Escape')
  await expect(ask).toHaveCount(0)
  expect((await screen()).join('\n')).not.toContain('nothing-here')
  await paste('echo harmless')
  await expect.poll(async () => (await screen()).join('\n')).toContain('echo harmless')
  await expect(ask).toHaveCount(0)
  await page.keyboard.press('Escape')
})

test('text contrast and screen reader support reach the open terminal', async () => {
  await page.keyboard.press('Control+,')
  const s = page.getByRole('dialog', { name: 'Settings' })
  await expect(s).toBeVisible()
  await s.getByRole('button', { name: 'Appearance' }).click()
  await openGroup(s, 'Cursor, spacing and readability')
  await s.getByLabel('Text contrast').selectOption('4.5')
  await s.getByLabel('Screen reader support').check()
  await s.getByLabel('Screen reader support').scrollIntoViewIfNeeded()
  await page.screenshot({ path: shot('readability') })
  await s.getByRole('button', { name: 'Save' }).click()
  await expect
    .poll(() =>
      page.evaluate(() => {
        const o = [...(window as unknown as W).__fuyplexTerms.values()][0].options
        return [o.minimumContrastRatio, o.screenReaderMode]
      })
    )
    .toEqual([4.5, true])
})
