import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { Server } from 'ssh2'
import { ed25519Pair } from '../helpers/ed25519'

/** Nothing secret may reach the disk as readable text: passwords, terminal output, typed lines. */
const PASSWORD = 'Leak-pa55-Qx7'
const WRONG = 'Leak-wr0ng-Zk3'
const OUTPUT = 'Leak-0utput-Vb9'
const TYPED = 'Leak-typ3d-Hn4'
const SECRETS = [PASSWORD, WRONG, OUTPUT, TYPED]

let server: Server
let port: number
let tmp: string
let app: ElectronApplication | null = null

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-e2e-leak-'))
  fs.writeFileSync(
    path.join(tmp, 'settings.json'),
    JSON.stringify({ globalHotkeyEnabled: false, restoreSession: true, restoreHistory: true })
  )
  server = new Server({ hostKeys: [ed25519Pair().private] }, (client) => {
    client.on('authentication', (ctx) => {
      if (ctx.method === 'password' && ctx.password === PASSWORD) ctx.accept()
      else ctx.reject(['password'])
    })
    client.on('error', () => {})
    client.on('ready', () => {
      client.on('session', (accept) => {
        const s = accept()
        s.on('pty', (ok) => ok())
        s.on('shell', (ok) => {
          const ch = ok()
          ch.write('$ ')
          setTimeout(() => ch.write(`${OUTPUT}\r\n$ `), 1500)
          ch.on('data', (d: Buffer) => ch.write(d))
        })
      })
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as net.AddressInfo).port
})

test.afterAll(async () => {
  await app?.close().catch(() => undefined)
  server.close()
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
})

/** `file: secret` for every secret readable in a file under `dir`. */
function readable(dir: string): string[] {
  const found: string[] = []
  for (const e of fs.readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (!e.isFile()) continue
    const f = path.join(e.parentPath, e.name)
    let raw: Buffer
    try {
      raw = fs.readFileSync(f)
    } catch {
      continue // held open by the running app
    }
    for (const s of SECRETS)
      if (
        [s, Buffer.from(s).toString('base64').slice(0, -4), Buffer.from(s).toString('hex')].some(
          (x) => raw.includes(x) || raw.includes(Buffer.from(x, 'utf16le'))
        )
      )
        found.push(`${path.relative(dir, f)}: ${s}`)
  }
  return found
}

test('passwords and terminal text never reach the profile folder in readable form', async () => {
  const appTemp = (): string[] =>
    fs
      .readdirSync(os.tmpdir())
      .filter((n) => /^fuyplex-/i.test(n) && path.join(os.tmpdir(), n) !== tmp)
  const before = new Set(appTemp())
  const env = { ...process.env, FUYPLEX_USER_DATA: tmp, FUYPLEX_E2E: '1' } as Record<string, string>
  app = await electron.launch({ args: ['.'], env })
  const page = await app.firstWindow()
  await page.waitForSelector('.tab-pane.active .xterm')

  const text = (): Promise<string> =>
    page.evaluate(() => {
      type Buf = { length: number; getLine(i: number): { translateToString(t: boolean): string } }
      const terms = (
        window as unknown as { __fuyplexTerms: Map<string, { buffer: { active: Buf } }> }
      ).__fuyplexTerms
      return [...terms.values()]
        .map(({ buffer: { active: b } }) =>
          Array.from({ length: b.length }, (_, i) => b.getLine(i).translateToString(true)).join(
            '\n'
          )
        )
        .join('\n')
    })

  const add = (name: string, secret: string): Promise<unknown> =>
    page.evaluate(
      (h) =>
        (
          window as unknown as { fuyplex: { saveHost(h: object): Promise<unknown> } }
        ).fuyplex.saveHost(h),
      {
        protocol: 'ssh',
        name,
        host: '127.0.0.1',
        port,
        username: 'alice',
        group: null,
        auth: 'password',
        keyPath: null,
        secret
      }
    )
  await add('good-srv', PASSWORD)
  await add('bad-srv', WRONG)
  const row = (n: string): ReturnType<typeof page.locator> =>
    page.locator('.sidebar .host-item', { hasText: n }).locator('.host-name')
  await page.keyboard.press('ControlOrMeta+B')
  await row('good-srv').dblclick()
  const trust = page.getByRole('button', { name: 'Trust and connect' })
  await trust.waitFor()
  await page.waitForTimeout(500) // prompt dialogs ignore input for 400 ms
  await trust.click()
  await expect.poll(text, { timeout: 15_000 }).toContain(OUTPUT)
  await page.keyboard.type(TYPED)
  await expect.poll(text).toContain(TYPED)
  await page.keyboard.press('Enter') // only a terminal that was used is kept
  // A refused password goes through the error path.
  await row('bad-srv').dblclick()
  await page.waitForTimeout(3000)
  expect(readable(tmp)).toEqual([])

  await app.close()
  app = null
  // The history was really written, so the check above and below has something to find.
  expect(fs.statSync(path.join(tmp, 'session-history.bin')).size).toBeGreaterThan(100)
  expect(fs.readFileSync(path.join(tmp, 'hosts.json'), 'utf8')).toContain('good-srv')
  expect(readable(tmp)).toEqual([])
  expect(appTemp().filter((n) => !before.has(n))).toEqual([])
})
