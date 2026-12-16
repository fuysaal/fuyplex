// Local shells open whatever folder Fuyplex was started in. Started in System32 (a launch by
// Explorer, a scheduled task, an administrator), node-pty refused bare names that exist there:
// WSL and Command Prompt failed with SPAWN_FAILED.
import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

let tmp: string
let app: ElectronApplication | null = null

test.skip(process.platform !== 'win32', 'Windows only')

test.beforeAll(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-e2e-sys32-'))
  fs.writeFileSync(path.join(tmp, 'settings.json'), JSON.stringify({ restoreSession: false }))
})
test.afterAll(async () => {
  await app?.close()
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
})

test('started in System32, every installed shell still opens (WSL runs a command)', async () => {
  test.setTimeout(120000)
  app = await electron.launch({
    args: [path.resolve('.')],
    cwd: path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32'),
    env: { ...process.env, FUYPLEX_USER_DATA: tmp, FUYPLEX_E2E: '1' }
  })
  const page = await app.firstWindow()
  await page.waitForSelector('.tab-pane.active .xterm', { timeout: 10000 })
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
      const all = (window as unknown as { __fuyplexTerms: Map<string, T> }).__fuyplexTerms
      const b = [...all.values()].pop()!.buffer.active
      return Array.from(
        { length: b.length },
        (_, i) => b.getLine(i)?.translateToString(true) ?? ''
      ).join('\n')
    })
  const shells = await page.evaluate(() => window.fuyplex.listShells())
  for (const s of shells) {
    const r = await page.evaluate(
      (id) =>
        window.fuyplex.createLocal(80, 24, id).then(
          (v) => {
            window.fuyplex.close(v.id)
            return 'ok'
          },
          (e: Error) => e.message
        ),
      s.id
    )
    expect(r, s.label).toBe('ok')
  }

  // The way the user does it: the new-tab menu.
  const wsl = shells.find((s) => s.id === 'wsl')
  test.skip(!wsl, 'WSL is not installed')
  await page.getByRole('button', { name: 'Choose terminal' }).click()
  await page
    .locator('.shell-menu button:not([aria-label])', { hasText: wsl!.label })
    .first()
    .click()
  // Any prompt: the user's own PS1 may be anything.
  await expect.poll(text, { timeout: 60000 }).toMatch(/\S/)
  await page.locator('.tab-pane.active .xterm').last().click()
  await page.keyboard.type('echo wsl-$((40+2)); uname -s')
  await page.keyboard.press('Enter')
  await expect.poll(text, { timeout: 30000 }).toMatch(/wsl-42\s+Linux/)
  expect(await text()).not.toContain('could not start session')
  await page.screenshot({ path: 'test-results/wsl-system32.png' })
})
