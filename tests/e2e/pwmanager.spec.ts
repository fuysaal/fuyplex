// A host whose password lives in a real KeePassXC database (throw-away): the editor's
// Test button, Save, then a connect that unlocks the database once and logs in.
// Skipped on machines without KeePassXC.
import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page
} from '@playwright/test'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { Server } from 'ssh2'
import { ed25519Pair } from '../helpers/ed25519'
import { findTool, runTool } from '../../src/main/pwmanager/tools'
import { openGroup } from '../helpers/settingsGroups'

const PASSWORD = 'kp-e2e-pa55'
const DB_PASS = 'db-e2e-123'
const tool = findTool('keepassxc')

let server: Server
let port: number
let tmp: string
let db: string
let logins = 0
let app: ElectronApplication | null = null
let page: Page

test.skip(!tool, 'KeePassXC is not installed')

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-e2e-pwm-'))
  fs.writeFileSync(path.join(tmp, 'settings.json'), JSON.stringify({ restoreSession: false }))
  db = path.join(tmp, 'e2e.kdbx')
  const run = async (args: string[], input: string): Promise<void> => {
    const r = await runTool(tool!, args, { input, timeoutMs: 60_000 })
    expect(r.code, r.stderr).toBe(0)
  }
  await run(['db-create', '-q', '-p', db], `${DB_PASS}\n${DB_PASS}\n`)
  await run(['mkdir', '-q', db, 'Servers'], `${DB_PASS}\n`)
  await run(['add', '-q', '-u', 'alice', '-p', db, 'Servers/web'], `${DB_PASS}\n${PASSWORD}\n`)
  await run(['add', '-q', '-u', 'bob', '-p', db, 'Other'], `${DB_PASS}\nother\n`)

  const key = ed25519Pair()
  server = new Server({ hostKeys: [key.private] }, (client) => {
    client.on('authentication', (ctx) => {
      if (ctx.method === 'password' && ctx.username === 'alice' && ctx.password === PASSWORD) {
        logins++
        ctx.accept()
      } else ctx.reject(['password'])
    })
    client.on('error', () => {})
    client.on('ready', () => {
      client.on('session', (accept) => {
        const s = accept()
        s.on('pty', (a) => a())
        s.on('shell', (a) => a().write('VAULT-READY\r\n'))
      })
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as net.AddressInfo).port
  const url = `127.0.0.1:${port}`
  await run(
    ['add', '-q', '-u', 'alice', '--url', url, '-p', db, 'Servers/full'],
    `${DB_PASS}\n${PASSWORD}\n`
  )
  await run(
    ['add', '-q', '-u', 'me', '--url', 'https://mail.example.com', '-p', db, 'mail'],
    `${DB_PASS}\nx\n`
  )
  app = await electron.launch({
    args: ['.'],
    env: { ...process.env, FUYPLEX_USER_DATA: tmp, FUYPLEX_E2E: '1' }
  })
  page = await app.firstWindow()
  await page.waitForSelector('.tab-pane.active .xterm', { timeout: 10000 })
})

test.afterAll(async () => {
  await app?.close()
  server?.close()
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
})

const unlock = async (): Promise<void> => {
  const d = page.getByRole('dialog', { name: 'KeePassXC' })
  await expect(d).toBeVisible({ timeout: 30000 })
  await page.waitForTimeout(500) // prompt dialogs ignore input for 400 ms
  await d.locator('input').fill(DB_PASS)
  await d.getByRole('button', { name: 'OK' }).click()
}

test('a host takes its password from KeePassXC', async () => {
  await page.keyboard.press('ControlOrMeta+B')
  await page.getByRole('button', { name: 'New host' }).click()
  const ed = page.getByRole('dialog', { name: 'New host' })
  await ed.getByLabel('Name', { exact: true }).fill('kp-srv')
  await ed.getByLabel('Host', { exact: true }).fill('127.0.0.1')
  await ed.getByLabel('Port', { exact: true }).fill(String(port))
  await ed.getByLabel('Username').fill('alice')
  await ed.getByLabel('Password from').selectOption('keepassxc')
  // The saved-password field gives way to the entry's reference.
  await expect(ed.getByLabel('Password', { exact: true })).toHaveCount(0)
  await ed.getByLabel('Database').fill(db)
  const entry = ed.getByRole('combobox', { name: 'Entry' })
  await entry.fill('Servers/nope')
  await ed.getByRole('button', { name: 'Test' }).click()
  await unlock()
  await expect(ed.getByRole('status')).toContainText('no entry', { ignoreCase: true })
  // The unlock is remembered: the list and the second test ask nothing.
  await ed.getByRole('button', { name: 'Choose entry…' }).click()
  await expect(ed.getByText('4 entries: pick one')).toBeVisible()
  // The field at the very bottom of the dialog: the list still fits in the window.
  await entry.evaluate((el) => el.scrollIntoView({ block: 'end' }))
  await page.waitForTimeout(200) // a scroll closes an open list
  await entry.click()
  await page.waitForTimeout(400) // the list fades in
  await expect(ed.getByRole('listbox')).toBeInViewport({ ratio: 1 })
  await page.screenshot({ path: 'test-results/keepass-entries.png' })
  await page.getByRole('option', { name: 'Servers/web' }).click()
  await expect(entry).toHaveValue('Servers/web')
  await ed.getByRole('button', { name: 'Test' }).click()
  await expect(ed.getByRole('status')).toHaveText(`Works: a ${PASSWORD.length}-character password.`)
  await ed.getByRole('button', { name: 'Save' }).click()
  await expect(ed).toHaveCount(0)

  const [h] = await page.evaluate(() => window.fuyplex.listHosts())
  expect(h.vault).toEqual({ kind: 'keepassxc', database: db, entry: 'Servers/web', keyFile: null })
  expect(h.hasSecret).toBe(false)
  expect(fs.readFileSync(path.join(tmp, 'hosts.json'), 'utf8')).not.toContain(PASSWORD)

  // Connect: no password dialog; the manager (still unlocked) answers.
  await page.locator('.sidebar .host-item', { hasText: 'kp-srv' }).dblclick()
  await page.waitForTimeout(500)
  await page.getByRole('button', { name: 'Trust and connect' }).click()
  await expect.poll(() => logins, { timeout: 20000 }).toBe(1)

  // Settings > Security lists KeePassXC as found.
  await page.keyboard.press('ControlOrMeta+,')
  const st = page.getByRole('dialog', { name: 'Settings' })
  await st.getByRole('button', { name: 'Security' }).click()
  await openGroup(st, 'Password managers')
  await expect(st.getByRole('list', { name: 'Password manager tools' })).toContainText(
    /KeePassXC\s+found/
  )
  // Locking them makes the next connect ask for the database password again.
  await st.getByRole('button', { name: 'Lock password managers now' }).click()
  await page.keyboard.press('Escape')
  await page.locator('.sidebar .host-item', { hasText: 'kp-srv' }).dblclick()
  await unlock()
  await expect.poll(() => logins, { timeout: 20000 }).toBe(2)
})

test('an entry with title, URL and user name becomes a host on its own', async () => {
  for (const h of await page.evaluate(() => window.fuyplex.listHosts()))
    await page.evaluate((id) => window.fuyplex.removeHost(id), h.id)
  const before = logins
  await page.locator('.sidebar').getByRole('button', { name: 'New host' }).click()
  await page
    .getByRole('dialog', { name: 'New host' })
    .getByRole('button', { name: /Add from KeePassXC/ })
    .click()
  const d = page.getByRole('dialog', { name: 'Add from a password manager' })
  await expect(d.getByLabel('Password manager')).toHaveValue('keepassxc')
  await d.getByLabel('Database').fill(db)
  await d.getByRole('button', { name: 'Show entries' }).click()
  const list = d.getByRole('list', { name: 'Entries' })
  await expect(list.getByRole('listitem')).toHaveCount(3, { timeout: 30000 })
  await expect(d.getByRole('status')).toContainText('3 found')
  await expect(list).toContainText('put host:port in its URL field')
  const full = list.getByRole('listitem').filter({ hasText: 'full' })
  await full.getByRole('checkbox').check()
  await page.screenshot({ path: 'test-results/vault-import.png' })
  await d.getByRole('button', { name: 'Add host' }).click()
  await expect(d).toHaveCount(0)

  const [h] = await page.evaluate(() => window.fuyplex.listHosts())
  expect(h).toMatchObject({
    name: 'full',
    host: '127.0.0.1',
    port,
    username: 'alice',
    group: 'Servers',
    protocol: 'ssh',
    hasSecret: false,
    vault: { kind: 'keepassxc', database: db, entry: 'Servers/full', keyFile: null }
  })
  await page.locator('.sidebar .host-item', { hasText: 'full' }).dblclick()
  const trust = page.getByRole('button', { name: /Trust|Accept|Connect/ })
  await trust.click({ timeout: 4000 }).catch(() => {})
  await expect.poll(() => logins, { timeout: 20000 }).toBe(before + 1)
})

test('choosing an entry in the editor fills the empty fields', async () => {
  await page.locator('.sidebar').getByRole('button', { name: 'New host' }).click()
  const ed = page.getByRole('dialog', { name: 'New host' })
  await ed.getByLabel('Username').fill('typed')
  await ed.getByLabel('Password from').selectOption('keepassxc')
  await ed.getByLabel('Database').fill(db)
  await ed.getByRole('button', { name: 'Choose entry…' }).click()
  await expect(ed.getByText('4 entries: pick one')).toBeVisible({ timeout: 30000 })
  await ed.getByRole('combobox', { name: 'Entry' }).click()
  await page.getByRole('option', { name: 'Servers/full' }).click()
  await expect(ed.getByLabel('Name', { exact: true })).toHaveValue('full')
  await expect(ed.getByLabel('Host', { exact: true })).toHaveValue('127.0.0.1')
  await expect(ed.getByLabel('Port', { exact: true })).toHaveValue(String(port))
  await expect(ed.getByLabel('Username')).toHaveValue('typed')
  await page.screenshot({ path: 'test-results/vault-fill.png' })
  await ed.getByRole('button', { name: 'Cancel' }).click()
})
