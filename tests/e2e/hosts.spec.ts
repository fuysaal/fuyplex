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

const SHOT = path.resolve('test-results/screens/task-9-screenshot.png')
const PASSWORD = 'e2e-pa55'

interface XtermLike {
  buffer: {
    active: {
      length: number
      getLine(i: number): { translateToString(t: boolean): string } | undefined
    }
  }
}

let server: Server
let port: number
let tmp: string
let app: ElectronApplication | null = null
let page: Page

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-e2e-hosts-'))
  // This file checks what persists itself; restored tabs would add to its counts.
  fs.writeFileSync(path.join(tmp, 'settings.json'), JSON.stringify({ restoreSession: false }))
  const key = ed25519Pair()
  server = new Server({ hostKeys: [key.private] }, (client) => {
    client.on('authentication', (ctx) => {
      if (ctx.method === 'password' && ctx.username === 'alice' && ctx.password === PASSWORD) {
        ctx.accept()
      } else {
        ctx.reject(['password'])
      }
    })
    client.on('error', () => {})
    client.on('ready', () => {
      client.on('session', (accept) => {
        const s = accept()
        s.on('pty', (acceptPty) => acceptPty())
        s.on('shell', (acceptShell) => {
          const ch = acceptShell()
          ch.write('READY\r\n')
          ch.on('data', (d: Buffer) => ch.write(d))
        })
      })
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as net.AddressInfo).port
})

test.afterAll(async () => {
  await app?.close()
  server.close()
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
})

async function launch(): Promise<void> {
  app = await electron.launch({
    args: ['.'],
    env: { ...process.env, FUYPLEX_USER_DATA: tmp, FUYPLEX_E2E: '1' }
  })
  page = await app.firstWindow()
  await page.waitForSelector('.tab-pane.active .xterm', { timeout: 5000 })
  await page.locator('.tab-pane.active .xterm').first().click()
}

async function quit(): Promise<void> {
  await app?.close()
  app = null
}

const terminalText = (): Promise<string> =>
  page.evaluate(() =>
    [...(window as unknown as { __fuyplexTerms: Map<string, XtermLike> }).__fuyplexTerms.values()]
      .map((t) => {
        const b = t.buffer.active
        return Array.from({ length: b.length }, (_, i) =>
          b.getLine(i)?.translateToString(true)
        ).join('\n')
      })
      .join('\n')
  )

const hostItem = (): ReturnType<Page['locator']> =>
  page.locator('.sidebar .host-item', { hasText: 'test-srv' })

test('add host, connect with host-key dialog, persist across restart, quick connect', async () => {
  await launch()

  // Add a host through the editor.
  await page.keyboard.press('ControlOrMeta+B')
  await expect(page.locator('.sidebar')).toBeVisible()
  await page.getByRole('button', { name: 'New host' }).click()
  await page.getByLabel('Name', { exact: true }).fill('test-srv')
  await page.getByLabel('Host', { exact: true }).fill('127.0.0.1')
  await page.getByLabel('Port', { exact: true }).fill(String(port))
  await page.getByLabel('Username').fill('alice')
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD)
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(hostItem()).toHaveCount(1)
  await expect(page.locator('.dialog')).toHaveCount(0)

  // First connect: host-key dialog, then the echo shell.
  await hostItem().dblclick()
  await expect(page.getByRole('dialog', { name: 'New host key' })).toBeVisible()
  await page.waitForTimeout(500) // prompt dialogs ignore input for 400 ms
  await page.getByRole('button', { name: 'Trust and connect' }).click()
  await expect(page.locator('.tab-title', { hasText: 'test-srv' })).toHaveCount(1)
  await expect.poll(terminalText, { timeout: 15000 }).toContain('READY')
  await page.keyboard.type('echo-çş-1')
  await expect.poll(terminalText, { timeout: 10000 }).toContain('echo-çş-1')

  // Restart with the same user data: host persists, known host remembered.
  await quit()
  await launch()
  await page.keyboard.press('ControlOrMeta+B')
  await expect(hostItem()).toHaveCount(1)
  // Double-click on the middle of the name, as people do: the hover buttons' fade must not eat it.
  // Playwright waits for the sidebar's slide-in to settle first (a position read mid-animation
  // missed the name on a busy PC).
  const name = hostItem().locator('.host-name')
  await name.hover()
  await name.dblclick()
  await expect.poll(terminalText, { timeout: 15000 }).toContain('READY')
  await expect(page.locator('.dialog')).toHaveCount(0)

  // Palette: name + Enter opens a tab (screenshot with sidebar and palette open).
  const tabs = page.locator('.tab')
  const before = await tabs.count()
  await page.keyboard.press('ControlOrMeta+K')
  await expect(page.getByRole('dialog', { name: 'Quick connect' })).toBeVisible()
  // Before typing: the saved hosts and the way to everything else.
  await expect(page.getByRole('button', { name: /^\/help/ })).toBeVisible()
  await page.screenshot({ path: 'test-results/palette-start.png' })
  await page.keyboard.type('test-srv')
  await expect(page.locator('.palette-row')).toHaveCount(2)
  await page.screenshot({ path: SHOT })
  await page.keyboard.press('Enter')
  await expect(tabs).toHaveCount(before + 1)
  await expect(page.locator('.dialog')).toHaveCount(0)
  await expect
    .poll(async () => (await terminalText()).split('READY').length, { timeout: 15000 })
    .toBe(3)
})

test('an empty new host shows why it was not saved; a refused connection can be tried again', async () => {
  await page.keyboard.press('ControlOrMeta+Shift+N')
  const ed = page.getByRole('dialog', { name: 'New host' })
  await ed.getByLabel('Name', { exact: true }).press('Enter')
  await expect(ed.getByRole('alert')).toBeInViewport()
  await page.keyboard.press('Escape')

  await page.keyboard.press('ControlOrMeta+K')
  await page.keyboard.type('nobody@127.0.0.1:2')
  await page.keyboard.press('Enter')
  const refused = async (): Promise<number> =>
    (await terminalText()).split('connection refused').length - 1
  await expect.poll(refused, { timeout: 15000 }).toBe(1)
  expect(await terminalText()).toContain('press Enter to connect again')
  await expect(page.locator('.tab-title', { hasText: 'disconnected' })).toHaveCount(1)
  await page.keyboard.press('Enter')
  await expect.poll(refused, { timeout: 15000 }).toBe(2)
})
