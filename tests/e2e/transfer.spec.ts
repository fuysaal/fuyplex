// rz/sz (ZMODEM) and trz/tsz (trzsz) through Fuyplex's built-in SSH, against a
// throw-away Debian container with lrzsz and trzsz. Skipped without a running Docker.
import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page
} from '@playwright/test'
import { execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { findTools } from '../../src/main/containers'

const IMAGE = 'fuyplex-e2e-transfer'
const NAME = 'fuyplex-e2e-transfer-sshd'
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

test.skip(!dockerOk, 'Docker is not running')
test.setTimeout(240000)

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
  run(['run', '-d', '--rm', '-p', '127.0.0.1::22', '--name', NAME, IMAGE])
  port = Number(/:(\d+)\s*$/.exec(run(['port', NAME, '22']).trim().split('\n')[0])![1])
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-e2e-xfer-'))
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
    const terms = [
      ...(window as unknown as { __fuyplexTerms: Map<string, T> }).__fuyplexTerms.values()
    ]
    const b = terms[terms.length - 1].buffer.active
    return Array.from(
      { length: b.length },
      (_, i) => b.getLine(i)?.translateToString(true) ?? ''
    ).join('\n')
  })

/** The next open dialog (file or folder picker) answers with these paths. */
const pick = (paths: string[]): Promise<void> =>
  app!.evaluate(({ dialog }, p) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: p })) as never
  }, paths)

/** Prompts shown so far: a command is typed only once the last one is back. */
const prompts = async (): Promise<number> =>
  ((await text()).match(/tester@[^\n]*\$ /g) ?? []).length
const type = async (line: string): Promise<void> => {
  const before = await prompts()
  await page.keyboard.type(line)
  await page.keyboard.press('Enter')
  try {
    await expect.poll(prompts, { timeout: 60000 }).toBeGreaterThan(before)
  } catch (e) {
    throw new Error(`${(e as Error).message}\n--- terminal ---\n${await text()}`, { cause: e })
  }
}

test('rz, sz, trz and tsz move files both ways', async () => {
  await page.evaluate(
    (p) =>
      window.fuyplex.saveHost({
        protocol: 'ssh',
        name: 'xfer',
        host: '127.0.0.1',
        port: p,
        username: 'tester',
        group: null,
        auth: 'password',
        keyPath: null,
        secret: 'pa55-transfer'
      } as never),
    port
  )
  await page.keyboard.press('ControlOrMeta+B')
  await page.locator('.sidebar .host-item', { hasText: 'xfer' }).dblclick()
  await page.waitForTimeout(500)
  await page.getByRole('button', { name: 'Trust and connect' }).click()
  await expect.poll(text, { timeout: 30000 }).toMatch(/tester@[^\n]*\$ $/m)
  await page.locator('.tab-pane.active .xterm').last().click()

  // 1. sz: a file from the server, saved in the chosen folder.
  const dl = path.join(tmp, 'dl')
  fs.mkdirSync(dl)
  await pick([dl])
  await type("printf 'zmodem-ok\\n' > z.txt && sz z.txt")
  await expect.poll(() => fs.existsSync(path.join(dl, 'z.txt')), { timeout: 30000 }).toBe(true)
  await expect
    .poll(() => fs.readFileSync(path.join(dl, 'z.txt'), 'utf8'), { timeout: 15000 })
    .toBe('zmodem-ok\n')
  await expect.poll(text, { timeout: 15000 }).toContain('[fuyplex] received z.txt')

  // 2. rz: a binary file to the server, checked by its hash there.
  const up = path.join(tmp, 'up.bin')
  const data = crypto.randomBytes(700 * 1024)
  fs.writeFileSync(up, data)
  const sum = crypto.createHash('sha256').update(data).digest('hex')
  await pick([up])
  await type('rz')
  await expect.poll(text, { timeout: 60000 }).toContain('[fuyplex] sent up.bin')
  await type('sha256sum up.bin')
  await expect.poll(text, { timeout: 15000 }).toContain(`${sum}  up.bin`)

  // 3. tsz: trzsz download.
  const dl2 = path.join(tmp, 'dl2')
  fs.mkdirSync(dl2)
  await pick([dl2])
  await type("printf 'trzsz-ok' > t.txt && tsz t.txt")
  await expect.poll(() => fs.existsSync(path.join(dl2, 't.txt')), { timeout: 30000 }).toBe(true)
  await expect
    .poll(() => fs.readFileSync(path.join(dl2, 't.txt'), 'utf8'), { timeout: 15000 })
    .toBe('trzsz-ok')

  // 4. trz: trzsz upload.
  const up2 = path.join(tmp, 'up2.bin')
  const data2 = crypto.randomBytes(300 * 1024)
  fs.writeFileSync(up2, data2)
  const sum2 = crypto.createHash('sha256').update(data2).digest('hex')
  await pick([up2])
  await type('trz')
  await expect
    .poll(text, { timeout: 30000 })
    .toMatch(/Saved 1 file\/directory to \/home\/tester\s+- up2\.bin/)
  await type('sha256sum up2.bin')
  await expect.poll(text, { timeout: 20000 }).toContain(`${sum2}  up2.bin`)
  await page.screenshot({ path: 'test-results/transfer.png' })

  // 5. A server without the tools: the shell's "not found" gets a hint, once.
  await type('(PATH=/nowhere rz)')
  await expect.poll(text, { timeout: 15000 }).toContain('lrzsz is not installed on this server')
  await type('(PATH=/nowhere sz x)')
  expect((await text()).match(/is not installed on this server/g)).toHaveLength(1)
})
