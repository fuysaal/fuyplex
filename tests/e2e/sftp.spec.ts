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
import { utils } from 'ssh2'
import { startSftpServer, type SftpTestServer } from '../helpers/sftpServer'
import { waitForShell } from '../helpers/shellReady'

let tmp: string
let server: SftpTestServer
let app: ElectronApplication
let page: Page
let remoteRoot: string
let localDir: string

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-e2e-sftp-'))
  remoteRoot = path.join(tmp, 'remote')
  localDir = path.join(tmp, 'local')
  fs.mkdirSync(path.join(localDir, 'site', 'css'), { recursive: true })
  fs.writeFileSync(path.join(localDir, 'site', 'index.html'), '<h1>fuyplex</h1>')
  fs.writeFileSync(path.join(localDir, 'site', 'css', 'a.css'), 'body{}')
  fs.writeFileSync(path.join(localDir, 'big.bin'), Buffer.alloc(3 * 1024 * 1024, 1))
  server = await startSftpServer({
    root: remoteRoot,
    user: 'alice',
    password: 'pw',
    hostKey: utils.generateKeyPairSync('ecdsa', { bits: 256 }).private
  })
  fs.writeFileSync(path.join(remoteRoot, 'home', 'server.log'), 'log line\n')
  app = await electron.launch({
    args: ['.'],
    env: { ...process.env, FUYPLEX_USER_DATA: path.join(tmp, 'data'), FUYPLEX_E2E: '1' }
  })
  page = await app.firstWindow()
  await waitForShell(page)
})

test.afterAll(async () => {
  await app.close()
  await server.close()
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
})

const localPanel = (): ReturnType<Page['locator']> =>
  page.getByRole('region', { name: 'Local files' })
const remotePanel = (): ReturnType<Page['locator']> =>
  page.getByRole('region', { name: 'Remote files' })
const row = (panel: ReturnType<Page['locator']>, name: string): ReturnType<Page['locator']> =>
  panel.locator('tr', { has: page.locator('.file-name', { hasText: new RegExp(`^${name}$`) }) })

test('open SFTP from the host menu and browse both sides', async () => {
  await page.locator('.titlebar').getByRole('button', { name: 'Hosts' }).click()
  await page.getByRole('button', { name: 'New host' }).click()
  const d = page.getByRole('dialog', { name: 'New host' })
  await d.getByLabel('Name', { exact: true }).fill('files')
  await d.getByLabel('Host', { exact: true }).fill('127.0.0.1')
  await d.getByLabel('Port', { exact: true }).fill(String(server.port))
  await d.getByLabel('Username').fill('alice')
  await d.getByLabel('Password', { exact: true }).fill('pw')
  await d.getByRole('button', { name: 'Save' }).click()

  await page.locator('.sidebar .host-item', { hasText: 'files' }).click({ button: 'right' })
  await page.getByRole('menu').getByRole('button', { name: 'Open SFTP' }).click()
  await expect(page.getByRole('dialog', { name: 'New host key' })).toBeVisible()
  await page.waitForTimeout(500)
  await page.getByRole('button', { name: 'Trust and connect' }).click()
  await expect(page.locator('.tab-title', { hasText: 'files — SFTP' })).toBeVisible()
  await expect(page.locator('.sftp-pane')).toHaveAttribute('data-sftp-state', 'ready', {
    timeout: 15000
  })
  await expect(remotePanel().getByLabel('Remote path')).toHaveValue('/home')
  await expect(row(remotePanel(), 'server.log')).toBeVisible()

  const lp = localPanel().getByLabel('Local path')
  await lp.click()
  await lp.fill(localDir)
  await lp.press('Enter')
  await expect(row(localPanel(), 'site')).toBeVisible()
  await expect(row(localPanel(), 'big.bin')).toContainText('3.0 MB')
})

test('upload a folder with the button and a file by drag and drop', async () => {
  await row(localPanel(), 'site').click()
  await localPanel().getByRole('button', { name: 'Upload' }).click()
  await expect(row(remotePanel(), 'site')).toBeVisible({ timeout: 10000 })
  expect(fs.readFileSync(path.join(remoteRoot, 'home', 'site', 'css', 'a.css'), 'utf8')).toBe(
    'body{}'
  )

  await row(localPanel(), 'big.bin').dragTo(remotePanel().locator('.file-list'))
  const t = page.getByRole('listitem', { name: 'Transfer big.bin' })
  await expect(t).toContainText('Done', { timeout: 15000 })
  expect(fs.statSync(path.join(remoteRoot, 'home', 'big.bin')).size).toBe(3 * 1024 * 1024)
  await page.screenshot({ path: path.resolve('test-results/screens/sftp.png') })
})

test('an existing file asks before overwriting', async () => {
  await row(localPanel(), 'big.bin').click()
  await localPanel().getByRole('button', { name: 'Upload' }).click()
  const items = page.getByRole('listitem', { name: 'Transfer big.bin' })
  await expect(items).toHaveCount(2)
  const second = items.nth(1)
  await expect(second).toContainText('Already exists')
  await second.getByRole('button', { name: 'Overwrite' }).click()
  await expect(second).toContainText('Done', { timeout: 15000 })
})

test('download, rename, new folder and delete', async () => {
  await row(remotePanel(), 'server.log').dblclick()
  await expect(row(localPanel(), 'server.log')).toBeVisible({ timeout: 10000 })
  expect(fs.readFileSync(path.join(localDir, 'server.log'), 'utf8')).toBe('log line\n')

  await row(remotePanel(), 'server.log').click()
  await remotePanel().getByRole('button', { name: 'Rename' }).click()
  await remotePanel().getByLabel('New name').fill('old.log')
  await remotePanel().getByLabel('New name').press('Enter')
  await expect(row(remotePanel(), 'old.log')).toBeVisible()

  await remotePanel().getByRole('button', { name: 'New folder' }).click()
  await remotePanel().getByLabel('Folder name').fill('backups')
  await remotePanel().getByLabel('Folder name').press('Enter')
  await expect(row(remotePanel(), 'backups')).toBeVisible()

  await row(remotePanel(), 'site').click()
  await remotePanel().locator('.file-list').press('Delete')
  await expect(remotePanel().getByRole('alert')).toContainText('permanently')
  await remotePanel().getByRole('button', { name: 'Delete', exact: true }).first().click()
  await expect(row(remotePanel(), 'site')).toHaveCount(0)
  expect(fs.existsSync(path.join(remoteRoot, 'home', 'site'))).toBe(false)
})

test('either panel can show any SSH host: server to server copy', async () => {
  await page.getByLabel('Left panel source').selectOption({ label: 'files' })
  const left = page.getByRole('region', { name: 'Left files' })
  const right = page.getByRole('region', { name: 'Right files' })
  await expect(left.getByLabel('Left path')).toHaveValue('/home', { timeout: 10000 })
  await row(left, 'backups').dblclick()
  await expect(left.getByLabel('Left path')).toHaveValue('/home/backups')
  await row(right, 'old.log').click()
  await expect(right.getByRole('button', { name: 'Copy' })).toBeEnabled()
  await right.getByRole('button', { name: 'Copy' }).click()
  await expect(row(left, 'old.log')).toBeVisible({ timeout: 10000 })
  expect(fs.readFileSync(path.join(remoteRoot, 'home', 'backups', 'old.log'), 'utf8')).toBe(
    'log line\n'
  )
  await page.screenshot({ path: path.resolve('test-results/screens/sftp-server-to-server.png') })
  // Back to this PC: the left panel shows local files again.
  await page.getByLabel('Left panel source').selectOption({ label: 'This PC' })
  await expect(page.getByRole('region', { name: 'Local files' })).toBeVisible()
})

test('SFTP for a terminal that is not a saved host (Ctrl+Shift+O)', async () => {
  await page.keyboard.press('ControlOrMeta+K')
  await page.keyboard.type(`alice@127.0.0.1:${server.port}`)
  await page.keyboard.press('Enter')
  // Quick connect may try local keys first; answer only the password. A fresh
  // prompt ignores input for its first 400 ms (useArmed), so retry until it closes.
  const pw = page.getByRole('dialog', { name: 'Password' })
  const phrase = page.getByRole('dialog', { name: 'Key passphrase' })
  await expect
    .poll(
      async () => {
        if (await phrase.isVisible()) await phrase.getByRole('button', { name: 'Cancel' }).click()
        if (await pw.isVisible()) {
          await pw.locator('input').fill('pw')
          await pw.getByRole('button', { name: 'OK' }).click()
          await page.waitForTimeout(300)
          return !(await pw.isVisible())
        }
        return false
      },
      { timeout: 20000 }
    )
    .toBe(true)
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          type T = {
            buffer: {
              active: { length: number; getLine(i: number): { translateToString(): string } }
            }
          }
          const terms = [
            ...(window as unknown as { __fuyplexTerms: Map<string, T> }).__fuyplexTerms.values()
          ]
          const b = terms[terms.length - 1].buffer.active
          return Array.from({ length: b.length }, (_, i) => b.getLine(i).translateToString()).join(
            '\n'
          )
        }),
      { timeout: 15000 }
    )
    .toContain('READY')
  await page.keyboard.press('ControlOrMeta+Shift+O')
  await expect(page.locator('.tab-title', { hasText: '— SFTP' }).last()).toBeVisible()
  const remote = page.locator('.tab-pane.active').getByRole('region', { name: 'Remote files' })
  await expect(remote.getByLabel('Remote path')).toHaveValue('/home', { timeout: 15000 })
  await expect(row(remote, 'backups')).toBeVisible()
  await expect(
    page.locator('.tab-pane.active').getByLabel('Right panel source').locator('option:checked')
  ).toContainText('(terminal)')
})

test('the panel of a terminal follows its folder, until told not to', async () => {
  const pane = page.locator('.tab-pane.active')
  const remote = pane.getByRole('region', { name: 'Remote files' })
  const follow = pane.getByRole('button', { name: "Follow the terminal's folder" })
  const tabs = page.getByRole('tab')
  const cd = async (to: string): Promise<void> => {
    await tabs.nth((await tabs.count()) - 2).click()
    await pane.locator('.xterm-helper-textarea').focus()
    await page.keyboard.type(`cd ${to}`)
    await page.keyboard.press('Enter')
    await page.waitForTimeout(300)
    await tabs.last().click()
  }
  await expect(follow).toHaveAttribute('aria-pressed', 'true')
  await cd('/home/backups')
  await expect(remote.getByLabel('Remote path')).toHaveValue('/home/backups')
  // A folder that cannot be opened leaves the panel where it is.
  await cd('/home/no-such-folder')
  await page.waitForTimeout(500)
  await expect(remote.getByLabel('Remote path')).toHaveValue('/home/backups')
  await expect(remote.getByRole('alert')).toHaveCount(0)
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/follow.png` })
  await follow.click()
  await cd('/home')
  await page.waitForTimeout(500)
  await expect(remote.getByLabel('Remote path')).toHaveValue('/home/backups')
  await follow.click()
  await expect(remote.getByLabel('Remote path')).toHaveValue('/home')
  await expect(row(remote, 'backups')).toBeVisible()
})
