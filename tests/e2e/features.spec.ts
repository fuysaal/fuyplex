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
import net from 'node:net'
import { waitForShell } from '../helpers/shellReady'
import { openGroup } from '../helpers/settingsGroups'
import { writePlainBashHome } from '../helpers/home'
import { WIN, cdSystem, echo, promptRe, sleepThen, sum, systemPromptRe } from '../helpers/sh'

let app: ElectronApplication
let page: Page
let tmp: string

async function launch(): Promise<void> {
  app = await electron.launch({
    args: ['.'],
    // A private home: SSH keys made by the tests never touch the real .ssh folder.
    env: {
      ...process.env,
      FUYPLEX_USER_DATA: tmp,
      FUYPLEX_E2E: '1',
      USERPROFILE: path.join(tmp, 'home'),
      // Linux / macOS read the home folder from HOME.
      ...(WIN ? {} : { HOME: path.join(tmp, 'home') })
    }
  })
  page = await app.firstWindow()
  await waitForShell(page)
}

/** Text of every terminal, lower-cased. */
const allTerminalsText = (): Promise<string> =>
  page.evaluate(() => {
    type T = {
      buffer: {
        active: { length: number; getLine(i: number): { translateToString(t: boolean): string } }
      }
    }
    const terms = [
      ...(window as unknown as { __fuyplexTerms: Map<string, T> }).__fuyplexTerms.values()
    ]
    return terms
      .map((t) => {
        const b = t.buffer.active
        return Array.from({ length: b.length }, (_, i) =>
          b.getLine(i).translateToString(true)
        ).join('\n')
      })
      .join('\n')
      .toLowerCase()
  })

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-e2e-features-'))
  writePlainBashHome(path.join(tmp, 'home'))
  // Short thresholds so the tests do not wait long; logs in a private folder.
  fs.writeFileSync(
    path.join(tmp, 'settings.json'),
    JSON.stringify({
      commandNotifySeconds: 5,
      sessionLogging: true,
      castRecording: true,
      logDir: path.join(tmp, 'logs'),
      globalHotkeyEnabled: false
    })
  )
  await launch()
})

test.afterAll(async () => {
  await app.close()
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
})

/** Text of the most recently opened terminal, lower-cased. */
const lastTerminalText = (): Promise<string> =>
  page.evaluate(() => {
    type T = {
      buffer: {
        active: { length: number; getLine(i: number): { translateToString(t: boolean): string } }
      }
    }
    const terms = [
      ...(window as unknown as { __fuyplexTerms: Map<string, T> }).__fuyplexTerms.values()
    ]
    const b = terms[terms.length - 1].buffer.active
    return Array.from({ length: b.length }, (_, i) => b.getLine(i).translateToString(true))
      .join('\n')
      .toLowerCase()
  })

/** Number of highlight decorations in the most recent terminal. */
const decorations = (): Promise<number> =>
  page.evaluate(() => {
    type T = { _core: { _decorationService: { decorations: Iterable<unknown> } } }
    const terms = [
      ...(window as unknown as { __fuyplexTerms: Map<string, T> }).__fuyplexTerms.values()
    ]
    return [...terms[terms.length - 1]._core._decorationService.decorations].length
  })

test('keywords and addresses are highlighted in output', async () => {
  await page.locator('.tab-pane.active .xterm').first().click()
  await page.keyboard.type(echo('ERROR: 10.0.0.5:22 refused - warning - done'))
  await page.keyboard.press('Enter')
  await expect.poll(lastTerminalText, { timeout: 15000 }).toContain('error: 10.0.0.5:22')
  await expect.poll(decorations, { timeout: 5000 }).toBeGreaterThanOrEqual(5)
  await page.screenshot({ path: path.resolve('test-results/screens/highlights.png') })
})

const tabTitles = (): Promise<string[]> => page.locator('.titlebar .tab-title').allTextContents()
const settings = (): ReturnType<Page['locator']> => page.getByRole('dialog', { name: 'Settings' })

test('a long command in a background tab marks the tab when it ends', async () => {
  await page.locator('.tab-pane.active .xterm').first().click()
  // Under load PowerShell can take seconds to show its prompt; keys typed before it are lost.
  await expect.poll(allTerminalsText, { timeout: 30000 }).toMatch(promptRe)
  await page.keyboard.type(sleepThen(6, 'slept'))
  await page.keyboard.press('Enter')
  await page.keyboard.press('ControlOrMeta+T')
  await expect.poll(async () => (await tabTitles()).length).toBe(2)
  try {
    await expect(
      page.locator('.tab').first().getByRole('img', { name: 'Needs attention' })
    ).toBeVisible({
      timeout: 15000
    })
  } catch (e) {
    console.log('DIAG', JSON.stringify(await allTerminalsText()))
    throw e
  }
})

test('Ctrl+Shift+F finds text in every terminal and jumps to it', async () => {
  await page.locator('.tab-pane.active .xterm').first().click()
  await page.keyboard.type(echo('needle-in-tab-two'))
  await page.keyboard.press('Enter')
  await expect.poll(lastTerminalText, { timeout: 15000 }).toContain('needle-in-tab-two')
  await page.locator('.tab').first().click()
  await page.keyboard.press('ControlOrMeta+Shift+F')
  const d = page.getByRole('dialog', { name: 'Find in all terminals' })
  await d.locator('input').fill('needle-in-tab')
  await expect(d.getByRole('status')).toContainText('in 1 tab')
  await page.screenshot({ path: path.resolve('test-results/screens/find-all.png') })
  await page.keyboard.press('Enter')
  await expect(d).toHaveCount(0)
  await expect(page.locator('.tab.active')).toHaveCount(1)
  expect(await page.locator('.tab').nth(1).getAttribute('class')).toContain('active')
})

test('workspaces: save the open tabs, open them again from Ctrl+K', async () => {
  await page.keyboard.press('ControlOrMeta+,')
  await settings().getByRole('button', { name: 'Workspaces' }).click()
  await settings().getByLabel('New workspace name').fill('Dev setup')
  await settings().getByRole('button', { name: 'Save open tabs' }).click()
  const card = settings().getByRole('region', { name: 'Workspace Dev setup' })
  await expect(card).toBeVisible()
  await card
    .locator('input[aria-label^="Command for"]')
    .first()
    .fill(echo(`ws-${sum(40, 2)}-started`))
  await card.getByRole('button', { name: 'Save changes' }).click()
  await expect(card.getByRole('status')).toHaveText('Saved')
  await page.screenshot({ path: path.resolve('test-results/screens/workspaces.png') })
  await page.keyboard.press('Escape')
  const before = (await tabTitles()).length
  await page.keyboard.press('ControlOrMeta+K')
  await page.keyboard.type('Dev setup')
  await expect(page.locator('.palette-row', { hasText: 'Dev setup' })).toBeVisible()
  await page.keyboard.press('Enter')
  await expect.poll(async () => (await tabTitles()).length).toBe(before + 2)
  // The command ran in the reopened pane (its output, not just the typed text).
  await expect.poll(allTerminalsText, { timeout: 20000 }).toContain('ws-42-started')
})

test('workspaces: unsaved command opens as shown, same name refused, replace keeps commands', async () => {
  await page.keyboard.press('ControlOrMeta+,')
  await settings().getByRole('button', { name: 'Workspaces' }).click()
  const card = settings().getByRole('region', { name: 'Workspace Dev setup' })
  await expect(card).toBeVisible()
  // Same name again: refused with a pointer to Replace.
  await settings().getByLabel('New workspace name').fill('dev SETUP')
  await settings().getByRole('button', { name: 'Save open tabs' }).click()
  await expect(settings().locator('.form-error')).toContainText('Replace with open tabs')
  await expect(settings().getByRole('region', { name: /^Workspace / })).toHaveCount(1)
  // Edited but not saved: Open runs what the card shows.
  await card
    .locator('input[aria-label^="Command for"]')
    .first()
    .fill(echo(`ws-${sum(50, 5)}-unsaved`))
  const before = (await tabTitles()).length
  await card.getByRole('button', { name: 'Open', exact: true }).click()
  await expect.poll(async () => (await tabTitles()).length).toBe(before + 2)
  await expect.poll(allTerminalsText, { timeout: 20000 }).toContain('ws-55-unsaved')
  // Replace with the open tabs: the panes opened from the workspace keep their command.
  await page.keyboard.press('ControlOrMeta+,')
  await settings().getByRole('button', { name: 'Workspaces' }).click()
  await card.getByRole('button', { name: 'Replace with open tabs' }).click()
  await card.getByRole('button', { name: 'Replace', exact: true }).click()
  await expect(card.getByRole('status')).toHaveText('Replaced with the open tabs')
  await expect(card.locator('.ws-tab')).toHaveCount(before + 2)
  const commands = await card
    .locator('input[aria-label^="Command for"]')
    .evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value).filter(Boolean))
  expect(commands).toEqual(
    expect.arrayContaining([echo(`ws-${sum(40, 2)}-started`), echo(`ws-${sum(50, 5)}-unsaved`)])
  )
  await page.keyboard.press('Escape')
})

test('Features: switching highlights off stops painting new output', async () => {
  await page.keyboard.press('ControlOrMeta+,')
  await settings().getByRole('button', { name: 'Features' }).click()
  await page.screenshot({ path: path.resolve('test-results/screens/features.png') })
  await openGroup(settings(), 'Terminal')
  await settings().getByLabel('Highlight words and addresses in output').uncheck()
  await settings().getByRole('button', { name: 'Save' }).click()
  await expect(settings().getByRole('status')).toHaveText('Saved')
  await page.keyboard.press('Escape')
  // Windows: a Command Prompt tab; elsewhere a new tab of the default shell.
  await page.keyboard.press(WIN ? 'ControlOrMeta+Shift+M' : 'ControlOrMeta+T')
  await page.waitForTimeout(1500)
  await page.keyboard.type('echo ERROR 10.0.0.1')
  await page.keyboard.press('Enter')
  await expect.poll(lastTerminalText, { timeout: 15000 }).toContain('error 10.0.0.1')
  await page.waitForTimeout(500)
  expect(await decorations()).toBe(0)
})

test('logs are sealed and recordings play back', async () => {
  // Closing the cmd tab ends its session: its log gets its checksum.
  await page.keyboard.press('ControlOrMeta+W')
  await page.keyboard.press('ControlOrMeta+Shift+J')
  const list = page.getByRole('region', { name: 'Session logs' })
  const done = list.locator('.logs-item', { hasText: WIN ? 'cmd.exe' : 'bash' }).first()
  await expect(done).toBeVisible()
  await done.click()
  const view = page.getByRole('region', { name: 'Log text' })
  await view.getByRole('button', { name: 'Verify' }).click({ timeout: 10000 })
  await expect(view.locator('.log-verdict')).toHaveText('✓ Unchanged')
  await view.getByRole('button', { name: 'Play recording' }).click()
  await expect(page.getByLabel('Recording player')).toBeVisible()
  await page.waitForTimeout(1500)
  await page.screenshot({ path: path.resolve('test-results/screens/cast-player.png') })
})

test('SSH keys: create a key in the (private) .ssh folder', async () => {
  await page.keyboard.press('ControlOrMeta+,')
  await settings().getByRole('button', { name: 'SSH keys' }).click()
  await settings().getByLabel('File name').fill('id_e2e')
  await settings().getByLabel('Comment').fill('e2e@pc')
  await settings().getByRole('button', { name: 'Create key' }).click()
  await expect(settings().getByRole('region', { name: 'Key id_e2e' })).toContainText(
    'no passphrase'
  )
  expect(fs.readFileSync(path.join(tmp, 'home', '.ssh', 'id_e2e.pub'), 'utf8')).toMatch(
    /^ssh-ed25519 \S+ e2e@pc/
  )
  await page.screenshot({ path: path.resolve('test-results/screens/ssh-keys.png') })
  await page.keyboard.press('Escape')
})

test('a telnet host opens as a terminal', async () => {
  const srv = net.createServer((s) => s.write('Welcome to the switch\r\nlogin: '))
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  try {
    await page.keyboard.press('ControlOrMeta+Shift+N')
    const d = page.getByRole('dialog', { name: 'New host' })
    await d.getByLabel('Type').selectOption('telnet')
    await expect(d.getByText('Telnet sends everything')).toBeVisible()
    await d.getByLabel('Name', { exact: true }).fill('switch')
    await d.getByLabel('Host', { exact: true }).fill('127.0.0.1')
    await d
      .getByLabel('Port', { exact: true })
      .fill(String((srv.address() as net.AddressInfo).port))
    await d.getByRole('button', { name: 'Save' }).click()
    await expect(d).toHaveCount(0)
    const sidebar = page.getByRole('complementary', { name: 'Hosts' })
    if (!(await sidebar.isVisible()))
      await page.locator('.titlebar').getByRole('button', { name: 'Hosts' }).click()
    await page.locator('.sidebar .host-item', { hasText: 'switch' }).dblclick()
    await expect.poll(lastTerminalText, { timeout: 15000 }).toContain('welcome to the switch')
  } finally {
    srv.close()
  }
})

test('session restore: tabs, splits and folders come back after a restart', async () => {
  await page.keyboard.press('ControlOrMeta+T')
  await page.waitForTimeout(1500)
  await page.keyboard.type(cdSystem)
  await page.keyboard.press('Enter')
  await expect.poll(lastTerminalText, { timeout: 15000 }).toMatch(systemPromptRe)
  // A layout change saves the session (with the folder just reported).
  await page.keyboard.press('ControlOrMeta+Shift+ArrowDown')
  await expect(page.locator('.tab-pane.active .xterm')).toHaveCount(2)
  const titles = await tabTitles()
  await page.waitForTimeout(2000)
  await app.close()
  await launch()
  // Servers that are gone (the test telnet server) come back disconnected.
  const plain = async (): Promise<string[]> =>
    (await tabTitles()).map((t) => t.replace(' (disconnected)', ''))
  await expect
    .poll(plain, { timeout: 15000 })
    .toEqual(titles.map((t) => t.replace(' (disconnected)', '')))
  await expect(page.locator('.tab-pane.active .xterm')).toHaveCount(2)
  await expect.poll(lastTerminalText, { timeout: 20000 }).toMatch(systemPromptRe)
})
