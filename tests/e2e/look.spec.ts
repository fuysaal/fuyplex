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
import { openGroup } from '../helpers/settingsGroups'
import { WIN } from '../helpers/sh'

let app: ElectronApplication
let page: Page
let tmp: string
let files: string

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-e2e-look-'))
  // Keyword highlights off: every decoration below is a file-list colour.
  fs.writeFileSync(path.join(tmp, 'settings.json'), JSON.stringify({ highlightEnabled: false }))
  files = fs.mkdtempSync(path.join(os.tmpdir(), 'fx-list-'))
  fs.mkdirSync(path.join(files, 'folderA'))
  fs.writeFileSync(path.join(files, 'run.ps1'), 'echo hi')
  fs.writeFileSync(path.join(files, 'tool.cmd'), '@echo hi')
  fs.writeFileSync(path.join(files, 'notes.txt'), 'plain')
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
  fs.rmSync(files, { recursive: true, force: true })
})

/** Text and colour of each decoration in the most recent terminal. */
const painted = (): Promise<Array<{ text: string; color: string }>> =>
  page.evaluate(() => {
    type Deco = {
      marker: { line: number }
      options: { x?: number; width?: number; foregroundColor?: string }
    }
    type T = {
      buffer: { active: { getLine(y: number): { translateToString(trim: boolean): string } } }
      _core: { _decorationService: { decorations: Iterable<Deco> } }
    }
    const terms = [
      ...(window as unknown as { __fuyplexTerms: Map<string, T> }).__fuyplexTerms.values()
    ]
    const t = terms[terms.length - 1]
    return [...t._core._decorationService.decorations].map((d) => {
      const line = t.buffer.active.getLine(d.marker.line).translateToString(true)
      const x = d.options.x ?? 0
      return {
        text: line.slice(x, x + (d.options.width ?? 1)),
        color: d.options.foregroundColor ?? ''
      }
    })
  })

/** Font option of the most recent terminal (the WebGL renderer has no DOM rows to read). */
const termFont = (): Promise<string> =>
  page.evaluate(() => {
    type T = { options: { fontFamily?: string } }
    const terms = [
      ...(window as unknown as { __fuyplexTerms: Map<string, T> }).__fuyplexTerms.values()
    ]
    return terms[terms.length - 1].options.fontFamily ?? ''
  })

const run = async (cmd: string): Promise<void> => {
  await page.locator('.tab-pane.active .xterm').first().click()
  await page.keyboard.type(cmd)
  await page.keyboard.press('Enter')
}

test('the bundled Meslo font is the terminal font', async () => {
  expect(await termFont()).toContain('Meslo LG M')
  expect(await page.evaluate(() => document.fonts.check("14px 'Meslo LG M'"))).toBe(true)
})

test('PowerShell 7 listing: folders and scripts get the macOS colours', async () => {
  test.skip(!WIN, 'Windows shells')
  await run(`Get-ChildItem '${files}'`)
  await expect
    .poll(async () => (await painted()).map((p) => p.text).sort(), { timeout: 15000 })
    .toEqual(['folderA', 'tool.cmd'])
  const p = await painted()
  // Folder blue, program red (bright slots of the dark Graphite scheme); notes.txt stays
  // plain and run.ps1 keeps the colour PowerShell 7 gives .ps1 files itself.
  expect(p.find((x) => x.text === 'folderA')?.color).toBe('#8f82ff')
  expect(p.find((x) => x.text === 'tool.cmd')?.color).toBe('#fc391f')
  await page.screenshot({ path: path.resolve('test-results/screens/listing-pwsh.png') })
})

test('Command Prompt dir is coloured too', async () => {
  test.skip(!WIN, 'Windows shells')
  await page.keyboard.press('ControlOrMeta+Shift+M')
  await page.waitForTimeout(1500)
  await run(`dir "${files}"`)
  await expect
    .poll(async () => (await painted()).map((p) => p.text), { timeout: 15000 })
    .toEqual(expect.arrayContaining(['.', '..', 'folderA', 'run.ps1', 'tool.cmd']))
  expect((await painted()).some((p) => p.text === 'notes.txt')).toBe(false)
  await page.screenshot({ path: path.resolve('test-results/screens/listing-cmd.png') })
})

test('Appearance: font cards and file list colours', async () => {
  await page.keyboard.press('ControlOrMeta+,')
  const dlg = page.getByRole('dialog', { name: 'Settings' })
  await dlg.getByRole('button', { name: 'Appearance' }).click()
  const fonts = dlg.getByRole('radiogroup', { name: 'Font' })
  await openGroup(dlg, 'Font')
  await expect(fonts.getByRole('radio', { name: /Meslo LG M/ })).toHaveAttribute(
    'aria-checked',
    'true'
  )
  await expect(fonts.getByRole('radio')).toHaveCount(13)
  await openGroup(dlg, 'File list colours')
  await expect(dlg.getByLabel('Colour of folders')).toHaveValue('blue')
  await dlg.screenshot({ path: path.resolve('test-results/screens/appearance-fonts.png') })
  // One group is open at a time: opening Font folds File list colours, and back.
  await openGroup(dlg, 'Font')
  await fonts.getByRole('radio', { name: /JetBrains Mono/ }).click()
  await openGroup(dlg, 'File list colours')
  await dlg.getByLabel('Colour of folders').selectOption('green')
  await dlg.getByRole('button', { name: 'Save' }).click()
  await page.keyboard.press('Escape')
  await expect.poll(termFont).toContain('JetBrains Mono')
  // Saved colours repaint what is on screen. The listing is produced by the
  // Windows-shell tests above (skipped off Windows), so only assert the
  // repaint where that listing exists.
  if (WIN)
    await expect
      .poll(async () => (await painted()).find((p) => p.text === 'folderA')?.color)
      .toBe('#31e722')
})
