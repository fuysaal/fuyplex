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
import { osc, sleepOsc } from '../helpers/sh'

let app: ElectronApplication
let page: Page
let tmp: string
let logDir: string

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-e2e-power-'))
  logDir = path.join(tmp, 'logs')
  app = await electron.launch({
    args: ['.'],
    env: { ...process.env, FUYPLEX_USER_DATA: path.join(tmp, 'data'), FUYPLEX_E2E: '1' }
  })
  page = await app.firstWindow()
  await waitForShell(page)
})

test.afterAll(async () => {
  await app.close()
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
})

/** Text of every terminal, joined. */
const allText = (): Promise<string> =>
  page.evaluate(() => {
    type T = {
      buffer: {
        active: { length: number; getLine(i: number): { translateToString(t: boolean): string } }
      }
    }
    return [...(window as unknown as { __fuyplexTerms: Map<string, T> }).__fuyplexTerms.values()]
      .map((t) =>
        Array.from({ length: t.buffer.active.length }, (_, i) =>
          t.buffer.active.getLine(i).translateToString(true)
        ).join('\n')
      )
      .join('\n=====\n')
  })

const focusTerm = (): Promise<void> => page.locator('.tab-pane.active .xterm').first().click()
const settings = (): ReturnType<Page['locator']> => page.getByRole('dialog', { name: 'Settings' })

test('palette runs commands with ">" and snippets typed into the terminal', async () => {
  await page.locator('.titlebar').getByRole('button', { name: 'Settings' }).click()
  await settings().getByRole('button', { name: 'Snippets' }).click()
  await settings().getByLabel('Name').fill('Say hello')
  await settings().getByLabel('Command').fill('echo snippet-ran-42')
  await settings().getByLabel('Press Enter after typing it').check()
  await settings().getByRole('button', { name: 'Add snippet' }).click()
  await expect(settings().getByRole('list', { name: 'Saved snippets' })).toContainText('Say hello')
  await page.keyboard.press('Escape')

  await focusTerm()
  await page.keyboard.press('ControlOrMeta+K')
  await page.keyboard.type('say hel')
  await page.keyboard.press('Enter')
  await expect.poll(allText, { timeout: 10000 }).toContain('snippet-ran-42')

  await page.keyboard.press('ControlOrMeta+K')
  await page.keyboard.type('>split right')
  await page.keyboard.press('Enter')
  await expect(page.locator('.tab-pane.active .xterm')).toHaveCount(2)
})

test('broadcast types into every pane of the tab', async () => {
  await focusTerm()
  await page.keyboard.press('ControlOrMeta+Shift+B')
  await expect(page.getByRole('img', { name: 'Broadcasting' })).toBeVisible()
  await page.keyboard.type('echo bc-$((6*7))x')
  await page.keyboard.press('Enter')
  await expect
    .poll(async () => (await allText()).match(/bc-\$\(\(6\*7\)\)x|bc-42x/g)?.length ?? 0, {
      timeout: 10000
    })
    .toBeGreaterThanOrEqual(2)
  await page.keyboard.press('ControlOrMeta+Shift+B')
  await expect(page.getByRole('img', { name: 'Broadcasting' })).toHaveCount(0)
})

test('OSC 52 sets the clipboard; OSC 9 in a background tab marks it', async () => {
  await focusTerm()
  await page.keyboard.type(osc('52;c;aGVsbG8tb3NjNTI='))
  await page.keyboard.press('Enter')
  await expect
    .poll(() => app.evaluate(({ clipboard }) => clipboard.readText()), { timeout: 10000 })
    .toBe('hello-osc52')

  await page.keyboard.type(sleepOsc(2, '9;build done'))
  await page.keyboard.press('Enter')
  await page.keyboard.press('ControlOrMeta+T')
  await expect(page.locator('.titlebar .tab')).toHaveCount(2)
  await expect(
    page.locator('.titlebar .tab').first().getByRole('img', { name: 'Needs attention' })
  ).toBeVisible({
    timeout: 10000
  })
  await page.locator('.titlebar .tab').first().click()
  await expect(page.getByRole('img', { name: 'Needs attention' })).toHaveCount(0)
})

test('multi-line paste asks first; declining pastes nothing', async () => {
  await focusTerm()
  await app.evaluate(({ clipboard }) => clipboard.writeText('echo line-one-x\necho line-two-x\n'))
  const ask = page.getByRole('dialog', { name: 'Paste confirmation' })
  await page.keyboard.press('ControlOrMeta+V')
  await expect(ask).toBeVisible()
  await expect(ask).toContainText('2 lines')
  await expect(ask.locator('.paste-preview')).toContainText('echo line-two-x')
  await ask.getByRole('button', { name: 'Cancel' }).click()
  await expect(ask).toBeHidden()
  await page.waitForTimeout(500)
  expect(await allText()).not.toContain('line-two-x')

  // Shift+Insert takes xterm's own paste path; it is guarded too. Esc cancels.
  await page.keyboard.press('Shift+Insert')
  await expect(ask).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(ask).toBeHidden()
  await page.waitForTimeout(300)
  expect(await allText()).not.toContain('line-two-x')
})

test('"Do not ask again" pastes and turns the warning off in Settings', async () => {
  await focusTerm()
  await app.evaluate(({ clipboard }) => clipboard.writeText('echo once-a-x\necho once-b-x\n'))
  const ask = page.getByRole('dialog', { name: 'Paste confirmation' })
  await page.keyboard.press('ControlOrMeta+V')
  await ask.getByLabel(/Do not ask again/).check()
  await ask.getByRole('button', { name: 'Paste' }).click()
  await expect(ask).toBeHidden()
  await expect.poll(async () => (await allText()).includes('once-b-x')).toBe(true)

  // The next multi-line paste goes straight in.
  await app.evaluate(({ clipboard }) => clipboard.writeText('echo twice-a-x\necho twice-b-x\n'))
  await page.keyboard.press('ControlOrMeta+V')
  await expect.poll(async () => (await allText()).includes('twice-b-x')).toBe(true)
  await expect(ask).toBeHidden()

  // Settings shows it off; turn it back on for the tests that follow.
  await page.keyboard.press('ControlOrMeta+,')
  await settings()
    .getByRole('button', { name: /Pasting and safety/ })
    .click()
  const warn = settings().getByLabel(/Ask before pasting text with several lines/)
  await expect(warn).not.toBeChecked()
  await warn.check()
  await settings().getByRole('button', { name: 'Save' }).click()
  await expect(settings().getByRole('status')).toHaveText('Saved')
  await page.keyboard.press('Escape')
})

test('colour scheme and session logging from Settings', async () => {
  await page.keyboard.press('ControlOrMeta+,')
  await settings().getByRole('button', { name: 'Appearance' }).click()
  await settings()
    .getByRole('combobox', { name: /^Terminal colours/ })
    .selectOption('nocturne')
  await settings().getByRole('button', { name: 'Save' }).click()
  await expect(settings().getByRole('status')).toHaveText('Saved')
  await settings().getByRole('button', { name: 'General' }).click()
  await settings()
    .getByRole('button', { name: /Session logs/ })
    .click()
  await settings()
    .getByLabel(/Record every session/)
    .check()
  await settings().getByLabel('Log folder').fill(logDir)
  await settings().getByRole('button', { name: 'Save' }).click()
  await expect(settings().getByRole('status')).toHaveText('Saved')
  await page.keyboard.press('Escape')
  await expect(page.locator('.tab-pane.active .terminal-host').first()).toHaveCSS(
    'background-color',
    'rgb(40, 42, 54)'
  )

  await page.keyboard.press('ControlOrMeta+T')
  await focusTerm()
  await page.keyboard.type('echo logged-marker-77')
  await page.keyboard.press('Enter')
  await expect.poll(allText, { timeout: 10000 }).toContain('logged-marker-77')
  await page.keyboard.press('ControlOrMeta+Shift+W')
  await expect
    .poll(
      () =>
        fs.existsSync(logDir)
          ? fs
              .readdirSync(logDir)
              .map((f) => fs.readFileSync(path.join(logDir, f), 'utf8'))
              .join('')
          : '',
      { timeout: 10000 }
    )
    .toMatch(/\[\d\d:\d\d:\d\d\] .*logged-marker-77/)
  await page.screenshot({ path: path.resolve('test-results/screens/power.png') })
})

test('host editor keeps a jump host and port forwards', async () => {
  await page.locator('.titlebar').getByRole('button', { name: 'Hosts' }).click()
  const addHost = async (name: string): Promise<void> => {
    await page.getByRole('button', { name: 'New host' }).click()
    const d = page.getByRole('dialog', { name: 'New host' })
    await d.getByLabel('Name', { exact: true }).fill(name)
    await d.getByLabel('Host', { exact: true }).fill(name + '.example')
    await d.getByLabel('Username').fill('ops')
    if (name === 'db') {
      await d.getByText('Jump host, proxy and port forwarding').click()
      await d
        .getByRole('combobox', { name: /^Jump host/ })
        .selectOption({ label: 'bastion (ops@bastion.example)' })
      await d.getByRole('button', { name: '+ Add forward' }).click()
      await d.getByLabel('Local port').fill('15432')
      await d.getByLabel('Target port').fill('5432')
      await d.getByRole('button', { name: '+ Add forward' }).click()
      await d.getByLabel('Forward type').nth(1).selectOption('D')
      await d.getByLabel('Local port').nth(1).fill('1080')
    }
    await d.getByRole('button', { name: 'Save' }).click()
    await expect(d).toHaveCount(0)
  }
  await addHost('bastion')
  await addHost('db')
  await page.locator('.sidebar .host-item', { hasText: 'db' }).click({ button: 'right' })
  await page.getByRole('menu').getByRole('button', { name: 'Edit' }).click()
  const e = page.getByRole('dialog', { name: 'Edit host' })
  await expect(e.getByRole('combobox', { name: /^Jump host/ })).toHaveValue(/.+/)
  await expect(e.getByLabel('Local port').first()).toHaveValue('15432')
  await expect(e.getByLabel('Forward type').nth(1)).toHaveValue('D')
  await page.screenshot({ path: path.resolve('test-results/screens/forwards.png') })
  await e.getByRole('button', { name: 'Cancel' }).click()
})
