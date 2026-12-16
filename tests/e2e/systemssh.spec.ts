// Hosts set to "Connect with Windows OpenSSH": the terminal and SFTP run the real ssh.exe.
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

const sshExe = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'OpenSSH', 'ssh.exe')
test.skip(process.platform !== 'win32' || !fs.existsSync(sshExe), 'needs Windows OpenSSH')

let tmp: string
let server: SftpTestServer
let app: ElectronApplication
let page: Page

const allText = (): Promise<string> =>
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
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-e2e-syssh-'))
  server = await startSftpServer({
    root: path.join(tmp, 'remote'),
    user: 'carol',
    password: 'pw-carol',
    hostKey: utils.generateKeyPairSync('ed25519').private
  })
  fs.writeFileSync(path.join(tmp, 'remote', 'home', 'notes.txt'), 'hello')
  app = await electron.launch({
    args: ['.'],
    env: {
      ...process.env,
      FUYPLEX_USER_DATA: path.join(tmp, 'data'),
      FUYPLEX_E2E: '1'
    }
  })
  page = await app.firstWindow()
  await waitForShell(page)
})

test.afterAll(async () => {
  await app?.close()
  await server?.close()
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
})

test('a Windows OpenSSH host: terminal login in the terminal, then SFTP with the dialogs', async () => {
  await page.locator('.titlebar').getByRole('button', { name: 'Hosts' }).click()
  await page.getByRole('button', { name: 'New host' }).click()
  const d = page.getByRole('dialog', { name: 'New host' })
  await d.getByLabel('Name', { exact: true }).fill('corp')
  await d.getByLabel('Host', { exact: true }).fill('127.0.0.1')
  await d.getByLabel('Port', { exact: true }).fill(String(server.port))
  await d.getByLabel('Username').fill('carol')
  await d.getByLabel('Connect with Windows OpenSSH (certificates and security keys)').check()
  await expect(d.getByRole('note')).toContainText('security keys')
  await d.getByRole('button', { name: 'Save' }).click()

  // Terminal: ssh.exe asks about the key and the password itself.
  await page.locator('.sidebar .host-item', { hasText: 'corp' }).dblclick()
  await expect.poll(allText, { timeout: 15000 }).toMatch(/continue connecting/)
  await page.locator('.tab-pane.active .xterm').first().click()
  await page.keyboard.type('yes')
  await page.keyboard.press('Enter')
  await expect.poll(allText, { timeout: 15000 }).toMatch(/password/i)
  await page.keyboard.type('pw-carol')
  await page.keyboard.press('Enter')
  await expect.poll(allText, { timeout: 15000 }).toContain('READY')

  // SFTP of the same host: the key is known now; the password comes from Fuyplex's dialog.
  await page.locator('.sidebar .host-item', { hasText: 'corp' }).click({ button: 'right' })
  await page.getByRole('menu').getByRole('button', { name: 'Open SFTP' }).click()
  const ask = page.getByRole('dialog', { name: `127.0.0.1:${server.port}` })
  await expect(ask).toContainText("carol@127.0.0.1's password", { timeout: 20000 })
  // The dialog ignores keys for a moment after it opens (no answer by a stray Enter).
  await page.waitForTimeout(500)
  await ask.locator('input').fill('pw-carol')
  await ask.getByRole('button', { name: 'OK' }).click()
  await expect(page.locator('.sftp-pane')).toHaveAttribute('data-sftp-state', 'ready', {
    timeout: 20000
  })
  await expect(
    page
      .getByRole('region', { name: 'Remote files' })
      .locator('.file-name', { hasText: 'notes.txt' })
  ).toBeVisible()
})
