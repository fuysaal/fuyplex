// A Kerberos host: Windows OpenSSH starts with GSSAPI (gssapi-with-mic) first. This PC
// has no domain ticket, so the login falls back to the password, typed in the terminal.
// Needs Docker and Windows OpenSSH.
import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page
} from '@playwright/test'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { findTools } from '../../src/main/containers'

const IMAGE = 'fuyplex-e2e-transfer'
const NAME = 'fuyplex-e2e-kerberos-sshd'
const docker = findTools().docker?.file ?? null
const run = (args: string[], timeout = 60000): string =>
  execFileSync(docker!, args, { timeout, stdio: 'pipe' }).toString()
const dockerOk = ((): boolean => {
  try {
    return docker !== null && run(['version', '--format', '{{.Server.Version}}'], 20000) !== ''
  } catch {
    return false
  }
})()

let tmp: string
let port: number
let app: ElectronApplication | null = null
let page: Page

test.skip(!dockerOk || process.platform !== 'win32', 'Docker and Windows OpenSSH are needed')
test.setTimeout(180000)

const rm = (): void => {
  try {
    run(['rm', '-f', NAME])
  } catch {
    /* not there */
  }
}

test.beforeAll(async () => {
  test.setTimeout(600000)
  run(['build', '-q', '-t', IMAGE, path.resolve('tests/fixtures/transfer-sshd')], 590000)
  rm()
  run([
    'run',
    '-d',
    '--rm',
    '-p',
    '127.0.0.1::22',
    '--name',
    NAME,
    IMAGE,
    '/usr/sbin/sshd',
    '-D',
    '-e',
    '-o',
    'GSSAPIAuthentication=yes',
    '-o',
    'LogLevel=DEBUG1'
  ])
  port = Number(/:(\d+)\s*$/.exec(run(['port', NAME, '22']).trim().split('\n')[0])![1])
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-e2e-krb-'))
  fs.writeFileSync(path.join(tmp, 'settings.json'), JSON.stringify({ restoreSession: false }))
  app = await electron.launch({
    args: ['.'],
    env: { ...process.env, FUYPLEX_USER_DATA: tmp, FUYPLEX_E2E: '1' }
  })
  page = await app.firstWindow()
  await page.waitForSelector('.tab-pane.active .xterm', { timeout: 10000 })
})

test.afterAll(async () => {
  await app?.close()
  rm()
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
})

const lastText = (): Promise<string> =>
  page.evaluate(() => {
    type T = {
      buffer: {
        active: {
          length: number
          getLine(i: number): { translateToString(t: boolean): string } | undefined
        }
      }
    }
    const terms = [
      ...(window as unknown as { __fuyplexTerms: Map<string, T> }).__fuyplexTerms.values()
    ]
    const b = terms[terms.length - 1].buffer.active
    return Array.from(
      { length: b.length },
      (_, i) => b.getLine(i)?.translateToString(true) ?? ''
    ).join('\n')
  })

test('a Kerberos host offers GSSAPI through Windows OpenSSH, then falls back', async () => {
  await page.keyboard.press('ControlOrMeta+B')
  await page.getByRole('button', { name: 'New host' }).click()
  const d = page.getByRole('dialog', { name: 'New host' })
  await d.getByLabel('Name', { exact: true }).fill('krb')
  await d.getByLabel('Host', { exact: true }).fill('127.0.0.1')
  await d.getByLabel('Port', { exact: true }).fill(String(port))
  await d.getByLabel('Username').fill('tester')
  await d.getByLabel('Authentication').selectOption('kerberos')
  await expect(d.getByLabel('Password', { exact: true })).toHaveCount(0)
  const openssh = d.getByLabel('Connect with Windows OpenSSH (certificates and security keys)')
  await expect(openssh).toBeChecked()
  await expect(openssh).toBeDisabled()
  await expect(d.getByRole('note').first()).toContainText('Windows sign-in')
  await d.getByRole('button', { name: 'Save' }).click()
  expect((await page.evaluate(() => window.fuyplex.listHosts()))[0].auth).toBe('kerberos')

  await page.locator('.sidebar .host-item', { hasText: 'krb' }).dblclick()
  await expect.poll(lastText, { timeout: 20000 }).toMatch(/continue connecting/)
  await page.locator('.tab-pane.active .xterm').last().click()
  await page.keyboard.type('yes')
  await page.keyboard.press('Enter')
  await expect.poll(lastText, { timeout: 20000 }).toMatch(/password/i)
  await page.keyboard.type('pa55-transfer')
  await page.keyboard.press('Enter')
  await expect.poll(lastText, { timeout: 20000 }).toMatch(/tester@[^\n]*\$ /)
  // The ssh.exe behind this tab was started with GSSAPI on and delegation off. (Without
  // a domain ticket the client cannot make a GSSAPI token, so the server never sees it.)
  const cmdLines = execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-Command',
      `Get-CimInstance Win32_Process -Filter "Name='ssh.exe'" | Where-Object { $_.CommandLine -match '-p ${port}' } | ForEach-Object { $_.CommandLine }`
    ],
    { encoding: 'utf8', timeout: 60000 }
  )
  expect(cmdLines).toContain('GSSAPIAuthentication=yes')
  expect(cmdLines).toContain('GSSAPIDelegateCredentials=no')
})
