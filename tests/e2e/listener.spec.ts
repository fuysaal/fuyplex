import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page
} from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import net from 'node:net'
import path from 'node:path'
import { waitForShell } from '../helpers/shellReady'

let app: ElectronApplication
let page: Page
let tmp: string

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
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-e2e-listener-'))
  fs.writeFileSync(
    path.join(tmp, 'settings.json'),
    JSON.stringify({ restoreSession: false, listenerEnabled: true })
  )
  app = await electron.launch({
    args: ['.'],
    env: { ...process.env, FUYPLEX_USER_DATA: tmp, FUYPLEX_E2E: '1' }
  })
  page = await app.firstWindow()
  await waitForShell(page)
})

test.afterAll(async () => {
  await app?.close()
  fs.rmSync(tmp, { recursive: true, force: true })
})

test('listener: open a port, a connection opens a tab with its output', async () => {
  await page.keyboard.press('ControlOrMeta+Shift+H')
  const d = page.getByRole('dialog', { name: 'Listener' })
  await expect(d.getByRole('heading', { name: 'Reverse-shell listener' })).toBeVisible()
  // A free ephemeral port.
  const probe = net.createServer()
  await new Promise<void>((r) => probe.listen(0, '127.0.0.1', () => r()))
  const port = (probe.address() as net.AddressInfo).port
  await new Promise<void>((r) => probe.close(() => r()))

  await d.getByLabel('Port').fill(String(port))
  await d.getByLabel('Listen on').selectOption('127.0.0.1')
  await d.getByRole('button', { name: 'Open port' }).click()
  await expect(d.getByText(`127.0.0.1:${port}`)).toBeVisible()
  await d.getByRole('button', { name: 'Done' }).click()

  // A "target" connects back and sends a prompt.
  const sock = net.connect(port, '127.0.0.1')
  await new Promise<void>((r) => sock.on('connect', () => r()))
  sock.write('root@target:/# ')
  await expect.poll(allText, { timeout: 10000 }).toContain('root@target')
  await expect
    .poll(() => page.locator('.titlebar .tab-title').allTextContents())
    .toEqual(expect.arrayContaining([expect.stringMatching(/^shell 127\.0\.0\.1/)]))

  // What we type reaches the socket.
  let fromClient = ''
  sock.on('data', (b) => (fromClient += b.toString()))
  await page.locator('.tab-pane.active .xterm').first().click()
  await page.keyboard.type('whoami')
  await page.keyboard.press('Enter')
  await expect.poll(() => fromClient, { timeout: 5000 }).toContain('whoami')
  sock.destroy()
})

test('listener: a port that asks holds the shell until it is accepted or rejected', async () => {
  const probe = net.createServer()
  await new Promise<void>((r) => probe.listen(0, '127.0.0.1', () => r()))
  const port = (probe.address() as net.AddressInfo).port
  await new Promise<void>((r) => probe.close(() => r()))

  await page.keyboard.press('ControlOrMeta+Shift+H')
  const d = page.getByRole('dialog', { name: 'Listener' })
  // The network choice explains the risk before a port is opened.
  await d.getByLabel('Listen on').selectOption('0.0.0.0')
  await expect(d.getByRole('note')).toContainText('Open to the network')
  await d.getByLabel('Listen on').selectOption('127.0.0.1')
  await d.getByLabel('Port').fill(String(port))
  await d.getByLabel('Ask before opening each shell').check()
  await d.getByRole('button', { name: 'Open port' }).click()
  await expect(d.getByText(`127.0.0.1:${port}`)).toBeVisible()
  await d.getByRole('button', { name: 'Done' }).click()
  const tabsBefore = await page.locator('.titlebar .tab-title').count()

  // Rejected: the card goes, the socket closes, no tab opens.
  const first = net.connect(port, '127.0.0.1')
  const closed = new Promise<void>((r) => first.on('close', () => r()))
  const card = page.getByRole('alertdialog', { name: 'Incoming shell' })
  await expect(card).toBeVisible()
  await expect(card).toContainText(`port ${port}`)
  await card.getByRole('button', { name: 'Reject' }).click()
  await closed
  await expect(card).toHaveCount(0)
  expect(await page.locator('.titlebar .tab-title').count()).toBe(tabsBefore)

  // Accepted: it opens as a tab with its early output.
  const second = net.connect(port, '127.0.0.1')
  await new Promise<void>((r) => second.on('connect', () => r()))
  second.write('root@accepted:/# ')
  await card.getByRole('button', { name: 'Accept' }).click()
  await expect(card).toHaveCount(0)
  await expect.poll(allText, { timeout: 10000 }).toContain('root@accepted')
  second.destroy()
})

test('listener off (setting): the dialog does not open', async () => {
  const tmp2 = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-e2e-listener-off-'))
  fs.writeFileSync(
    path.join(tmp2, 'settings.json'),
    JSON.stringify({ restoreSession: false, listenerEnabled: false })
  )
  const app2 = await electron.launch({
    args: ['.'],
    env: { ...process.env, FUYPLEX_USER_DATA: tmp2, FUYPLEX_E2E: '1' }
  })
  const page2 = await app2.firstWindow()
  await waitForShell(page2)
  await page2.keyboard.press('ControlOrMeta+Shift+H')
  await page2.waitForTimeout(400)
  await expect(page2.getByRole('dialog', { name: 'Listener' })).toHaveCount(0)
  await app2.close()
  fs.rmSync(tmp2, { recursive: true, force: true })
})
