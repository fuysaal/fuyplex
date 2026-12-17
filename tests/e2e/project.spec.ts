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
import { promptRe, sum } from '../helpers/sh'

let app: ElectronApplication
let page: Page
let tmp: string

const text = (): Promise<string> =>
  page.evaluate(() => {
    type T = {
      buffer: {
        active: {
          length: number
          getLine(i: number): { translateToString(t: boolean): string } | undefined
        }
      }
    }
    return [...(window as unknown as { __fuyplexTerms: Map<string, T> }).__fuyplexTerms.values()]
      .map((t) => {
        const b = t.buffer.active
        return Array.from(
          { length: b.length },
          (_, i) => b.getLine(i)?.translateToString(true) ?? ''
        ).join('\n')
      })
      .join('\n')
  })

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-e2e-project-'))
  fs.writeFileSync(
    path.join(tmp, 'settings.json'),
    JSON.stringify({ restoreSession: false, sessionLogging: true, logDir: path.join(tmp, 'logs') })
  )
  fs.writeFileSync(
    path.join(tmp, 'snippets.json'),
    JSON.stringify({
      version: 1,
      snippets: [
        {
          id: 'a',
          name: 'Two steps',
          command: `echo "step-one"\nwait: step-one\necho "step-${sum(1, 1)}"`,
          run: false,
          macro: true,
          bar: true
        },
        {
          id: 'b',
          name: 'Greet',
          command: 'ask: Name\necho "hi-{{Name}}"',
          run: false,
          macro: true,
          bar: true
        },
        { id: 'c', name: 'Palette only', command: 'echo x', run: true }
      ]
    })
  )
  app = await electron.launch({
    args: ['.'],
    env: { ...process.env, FUYPLEX_USER_DATA: tmp, FUYPLEX_E2E: '1' }
  })
  page = await app.firstWindow()
  await waitForShell(page)
  await expect.poll(text, { timeout: 30000 }).toMatch(promptRe)
})

test.afterAll(async () => {
  await app?.close()
  fs.rmSync(tmp, { recursive: true, force: true })
})

test('button bar: a macro waits for output; ask: fills a value', async () => {
  const bar = page.getByRole('toolbar', { name: 'Button bar' })
  await expect(bar.getByRole('button')).toHaveText(['Two steps', 'Greet', ''])
  await bar.getByRole('button', { name: 'Two steps' }).click()
  await expect.poll(text, { timeout: 20000 }).toContain('step-2')
  await bar.getByRole('button', { name: 'Greet' }).click()
  const d = page.getByRole('dialog', { name: 'Macro input' })
  await d.getByLabel('Name').fill('bob')
  await d.getByRole('button', { name: 'Continue' }).click()
  await expect.poll(text, { timeout: 20000 }).toContain('hi-bob')
})

test('project: scope, evidence from a selection, report with hashes', async () => {
  await page.keyboard.press('ControlOrMeta+Shift+U')
  const pane = page.getByRole('region', { name: 'Project' })
  await pane.getByLabel('Name', { exact: true }).fill('ACME test')
  await pane.getByLabel('Client').fill('ACME')
  await pane.getByLabel('Scope (one per line)').fill('10.0.0.0/24\nnot a host!')
  await expect(pane.getByText(/Not valid: not a host!/)).toBeVisible()
  await pane.getByLabel('Scope (one per line)').fill('10.0.0.0/24\n*.acme.local')
  await pane.getByRole('button', { name: 'Create project' }).click()
  await pane.getByRole('button', { name: 'Work on this project' }).click()
  await expect(page.getByRole('button', { name: 'Active project ACME test' })).toBeVisible()

  // A new terminal while the project is active: its log is filed under it.
  await page.keyboard.press('ControlOrMeta+T')
  await page.locator('.tab-pane.active .xterm').first().click()
  await expect
    .poll(async () => (await text()).match(new RegExp(promptRe.source, 'gim'))?.length ?? 0, {
      timeout: 30000
    })
    .toBeGreaterThan(1)
  await page.keyboard.type(`echo "proof-${sum(1, 41)}"`)
  await page.keyboard.press('Enter')
  await expect.poll(text, { timeout: 15000 }).toContain('proof-42')
  await page.keyboard.press('ControlOrMeta+Shift+A')
  await page.keyboard.press('ControlOrMeta+Shift+E')
  await expect(page.getByRole('status').filter({ hasText: 'Added to the evidence' })).toBeVisible()

  await page.keyboard.press('ControlOrMeta+Shift+U')
  await expect(pane.getByRole('heading', { name: 'Evidence (1)' })).toBeVisible({ timeout: 10000 })
  await pane.getByLabel('Note', { exact: true }).fill('Command execution as the test user')
  await pane.getByLabel('Note', { exact: true }).blur()
  await pane.getByLabel('Severity').selectOption('high')

  // A screenshot becomes a second piece of evidence.
  await page.locator('.tab').first().click()
  await page.keyboard.press('ControlOrMeta+K')
  await page
    .getByRole('dialog', { name: 'Quick connect' })
    .getByRole('textbox')
    .fill('>Screenshot the terminal')
  await page
    .getByRole('option', { name: /Screenshot the terminal/ })
    .first()
    .click()
  await page.keyboard.press('ControlOrMeta+Shift+U')
  await expect(pane.getByRole('heading', { name: 'Evidence (2)' })).toBeVisible({ timeout: 10000 })

  const file = path.join(tmp, 'report.md')
  await app.evaluate(({ dialog }, f) => {
    dialog.showSaveDialog = (async () => ({ canceled: false, filePath: f })) as never
  }, file)
  await pane.getByRole('button', { name: 'Report (.md)' }).click()
  await expect(pane.getByText(/Report saved/)).toBeVisible()
  const md = fs.readFileSync(file, 'utf8')
  expect(md).toContain('# ACME test')
  expect(md).toContain('`10.0.0.0/24`')
  expect(md).toContain('proof-42')
  expect(md).toContain('Command execution as the test user')
  expect(md).toMatch(/SHA-256 \(as taken\):\*\* `[0-9a-f]{64}`/)
  expect(md).toContain('[HIGH]')
  expect(md).toContain('**high:** 1')
  expect(md).toMatch(/## Session logs \([1-9]/)
  // The HTML report embeds the screenshot.
  const htmlFile = path.join(tmp, 'report.html')
  await app.evaluate(({ dialog }, f) => {
    dialog.showSaveDialog = (async () => ({ canceled: false, filePath: f })) as never
  }, htmlFile)
  await pane.getByRole('button', { name: 'Report (.html)' }).click()
  await expect(pane.getByText(/Report saved/).last()).toBeVisible()
  expect(fs.readFileSync(htmlFile, 'utf8')).toContain('data:image/png;base64,')

  await pane.getByRole('button', { name: 'Stop project mode' }).click()
  await expect(page.getByRole('button', { name: /^Active project/ })).toHaveCount(0)
})
