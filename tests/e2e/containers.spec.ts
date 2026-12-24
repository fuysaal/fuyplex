// A real container (throw-away alpine), when Docker answers: Terminals > Containers >
// Open runs a shell inside it. Skipped where Docker is not installed or not running.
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

const NAME = 'fuyplex-e2e-shell'
const docker = findTools().docker?.file ?? null
const dockerOk = ((): boolean => {
  if (!docker) return false
  try {
    execFileSync(docker, ['version', '--format', '{{.Server.Version}}'], {
      timeout: 20000,
      stdio: 'pipe'
    })
    return true
  } catch {
    return false
  }
})()

let tmp: string
let app: ElectronApplication | null = null
let page: Page

test.skip(!dockerOk, 'Docker is not running')

const rm = (): void => {
  try {
    execFileSync(docker!, ['rm', '-f', NAME], { timeout: 60000, stdio: 'pipe' })
  } catch {
    /* not there */
  }
}

test.beforeAll(async () => {
  rm()
  execFileSync(docker!, ['run', '-d', '--rm', '--name', NAME, 'alpine:3', 'sleep', '600'], {
    timeout: 180000,
    stdio: 'pipe'
  })
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-e2e-ctr-'))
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

const lastTerminal = (): Promise<string> =>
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

test('a shell inside a running Docker container', async () => {
  await page.getByRole('button', { name: 'Choose terminal' }).click()
  await page.getByRole('menu').getByRole('menuitem', { name: 'More terminals…' }).click()
  const d = page.getByRole('dialog', { name: 'Terminals' })
  const c = d.getByRole('region', { name: 'Containers' })
  await c.getByLabel('Filter containers').fill(NAME)
  await c.getByRole('button', { name: `Open a shell in ${NAME}` }).click({ timeout: 40000 })
  await expect(page.locator('.tab-title', { hasText: `${NAME} (docker)` })).toHaveCount(1)
  await page.waitForTimeout(1500)
  await page.keyboard.type('echo in-$((6*7)) && cat /etc/alpine-release\r')
  await expect.poll(lastTerminal, { timeout: 20000 }).toMatch(/in-42\s+3\.\d+/)
})

test('a split stays in the container, in the folder of the shell', async () => {
  const panes = page.locator('.tab-pane.active .xterm')
  // Background processes left by the shell sit in "/": they must not be taken for the shell.
  await page.keyboard.type(
    'for i in $(seq 1 90); do (cd / && sleep 90 >/dev/null 2>&1 &); done; ' +
      'mkdir -p "/srv/it\'s mine" && cd "/srv/it\'s mine" && echo at-$((40+2))\r'
  )
  await expect.poll(lastTerminal, { timeout: 20000 }).toContain('at-42')
  const before = await panes.count()
  await page.keyboard.press('ControlOrMeta+Shift+ArrowRight')
  await expect(panes).toHaveCount(before + 1, { timeout: 15000 })
  await page.waitForTimeout(1500)
  await page.keyboard.type('echo "[$PWD]" && cat /etc/alpine-release\r')
  await expect.poll(lastTerminal, { timeout: 20000 }).toMatch(/\[\/srv\/it's mine\]\s+3\.\d+/)
  await page.screenshot({ path: 'test-results/container-split.png' })

  // The folder is gone meanwhile: still a shell in the container.
  await page.keyboard.type('rmdir "/srv/it\'s mine"; echo gone-$((40+3))\r')
  await expect.poll(lastTerminal, { timeout: 20000 }).toContain('gone-43')
  await page.keyboard.press('ControlOrMeta+Shift+ArrowRight')
  await expect(panes).toHaveCount(before + 2, { timeout: 15000 })
  await page.waitForTimeout(1500)
  await page.keyboard.type('cat /etc/alpine-release && echo here-$((40+4))\r')
  await expect.poll(lastTerminal, { timeout: 20000 }).toMatch(/3\.\d+[\s\S]*here-44/)
})

test('a typed docker exec: a split opens the same container, and a local shell after exit', async () => {
  const panes = page.locator('.tab-pane.active .xterm')
  await page.keyboard.press('ControlOrMeta+T')
  await expect(panes).toHaveCount(1)
  await page.waitForTimeout(4000)
  await page.keyboard.type(`docker exec -it ${NAME} sh`)
  await page.keyboard.press('Enter')
  await expect.poll(lastTerminal, { timeout: 20000 }).toMatch(/\/ # $/m)
  await page.keyboard.press('ControlOrMeta+Shift+ArrowRight')
  await expect(panes).toHaveCount(2, { timeout: 15000 })
  await expect.poll(lastTerminal, { timeout: 30000 }).toMatch(/\/ #\s*$/)
  await page.keyboard.type('cat /etc/alpine-release && echo typed-$((40+5))\r')
  await expect.poll(lastTerminal, { timeout: 20000 }).toMatch(/3\.\d+[\s\S]*typed-45/)

  // A split of the split goes there too.
  await page.keyboard.press('ControlOrMeta+Shift+ArrowDown')
  await expect(panes).toHaveCount(3, { timeout: 15000 })
  await expect.poll(lastTerminal, { timeout: 30000 }).toMatch(/\/ #\s*$/)
  await page.screenshot({ path: 'test-results/typed-split.png' })

  // Back at the local prompt: an ordinary split.
  await page.keyboard.type('exit\r')
  await page.waitForTimeout(3000)
  await page.keyboard.press('ControlOrMeta+Shift+ArrowRight')
  await expect(panes).toHaveCount(4, { timeout: 15000 })
  await page.waitForTimeout(5000)
  expect(await lastTerminal()).not.toContain('docker exec')
})

test('a command the container only shows is not run by a split', async () => {
  const panes = page.locator('.tab-pane.active .xterm')
  await page.keyboard.press('ControlOrMeta+T')
  await expect(panes).toHaveCount(1)
  await page.waitForTimeout(4000)
  await page.keyboard.type(`docker exec -it ${NAME} sh`)
  await page.keyboard.press('Enter')
  await expect.poll(lastTerminal, { timeout: 20000 }).toMatch(/\/ # $/m)

  // The program in the container claims to be the prompt of the local shell.
  const report =
    process.platform === 'win32' ? ']9;9;"C:/"' : `]7;file://${os.hostname().toLowerCase()}/tmp`
  const script =
    `stty raw -echo; printf '\\033${report}\\033\\134'; sleep 1; ` +
    `printf 'docker exec -it fuyplex-e2e-%s sh' none; sleep 20; stty sane\n`
  execFileSync(docker!, ['exec', '-i', NAME, 'sh', '-c', 'cat > /tmp/fake'], { input: script })
  await page.keyboard.type('clear; sh /tmp/fake\r')
  await page.waitForTimeout(500)
  // A key that is not text makes Fuyplex read the command from the screen.
  await page.keyboard.press('ArrowUp')
  await expect.poll(lastTerminal, { timeout: 20000 }).toContain('fuyplex-e2e-none')
  await page.keyboard.press('ArrowUp')
  await page.waitForTimeout(300)
  await page.keyboard.press('Enter')
  await page.keyboard.press('ControlOrMeta+Shift+ArrowRight')
  await expect(panes).toHaveCount(2, { timeout: 15000 })
  // Shown at the prompt of the split, and run only once the user presses Enter.
  await expect.poll(lastTerminal, { timeout: 30000 }).toContain('fuyplex-e2e-none sh')
  await page.waitForTimeout(3000)
  expect(await lastTerminal()).not.toMatch(/No such container/i)
  await page.screenshot({ path: 'test-results/shown-split.png' })
  await page.keyboard.press('Enter')
  await expect.poll(lastTerminal, { timeout: 20000 }).toMatch(/No such container/i)

  // From the history: at the prompt of the split, and still known after a cursor key.
  await page.waitForTimeout(1000)
  await page.keyboard.type(`docker exec -it ${NAME} sh\r`)
  await expect.poll(lastTerminal, { timeout: 20000 }).toMatch(/\/ # $/m)
  await page.keyboard.type('exit\r')
  await page.waitForTimeout(3000)
  await page.keyboard.press('ArrowUp')
  await page.waitForTimeout(1000)
  await page.keyboard.press('Enter')
  await page.waitForTimeout(3000)
  for (const count of [3, 4]) {
    await page.keyboard.press('ControlOrMeta+Shift+ArrowDown')
    await expect(panes).toHaveCount(count, { timeout: 15000 })
    await expect.poll(lastTerminal, { timeout: 30000 }).toContain(`docker exec -it ${NAME} sh`)
    await page.waitForTimeout(2000)
    expect(await lastTerminal()).not.toMatch(/\/ #/)
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('End')
    await page.waitForTimeout(500)
    await page.keyboard.press('Enter')
    await expect.poll(lastTerminal, { timeout: 20000 }).toMatch(/\/ #\s*$/)
  }
})

test('Ctrl+K: a container by name, /docker and /help', async () => {
  const p = page.getByRole('dialog', { name: 'Quick connect' })
  const options = p.getByRole('option')
  const open = async (text: string): Promise<void> => {
    await page.keyboard.press('ControlOrMeta+K')
    await expect(p).toBeVisible()
    await page.keyboard.type(text)
  }
  const tabs = page.locator('.tab-title', { hasText: `${NAME} (docker)` })
  const before = await tabs.count()

  await open(NAME)
  await expect(p.locator('.palette-row.selected')).toContainText('Docker', { timeout: 20000 })
  await page.keyboard.press('Enter')
  await expect(tabs).toHaveCount(before + 1)
  await page.waitForTimeout(1500)
  await page.keyboard.type('echo pal-$((6*8))\r')
  await expect.poll(lastTerminal, { timeout: 20000 }).toContain('pal-48')

  await open('/docker alpine')
  await expect(options.filter({ hasText: NAME })).toBeVisible({ timeout: 20000 })
  await page.keyboard.press('Escape')

  // "/he" + Enter completes to the full list; a setting found there opens in Settings.
  await open('/he')
  await page.keyboard.press('Enter')
  await expect(options.filter({ hasText: 'Tunnels (port forwards)' })).toHaveCount(1)
  await page.screenshot({ path: 'test-results/palette-help.png' })
  await page.keyboard.type('search box in the title bar')
  await page.keyboard.press('Enter')
  const s = page.getByRole('dialog', { name: 'Settings' })
  await expect(s.getByLabel('Show a search box in the title bar')).toBeVisible()
  await page.keyboard.press('Escape')
})
