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
import net from 'node:net'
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

// A program in the container claims to be the prompt of the local shell (with every report a
// prompt makes, the key of the terminal guessed), before or in the middle of what is typed.
// What is typed there was meant for the container: a split must not run it on this computer.
const FAKE_PROMPT =
  (process.platform === 'win32'
    ? '\\033]9;9;"C:/"\\033\\134'
    : `\\033]7;file://${os.hostname().toLowerCase()}/tmp\\033\\134`) +
  '\\033]133;P;fuyplex=0123456789abcdef0123456789abcdef\\007'
for (const c of [
  { name: 'docker exec', before: '', typed: 'docker exec -it fuyplex-e2e-none sh' },
  { name: 'ssh', before: '', typed: 'ssh me@fuyplex-e2e-none.invalid' },
  { name: 'the end of a line', before: 'echo ', typed: 'ssh -A fuyplex-e2e-none.invalid' }
])
  test(`a false prompt in the container: a split does not run ${c.name} here`, async () => {
    const panes = page.locator('.tab-pane.active .xterm')
    await page.keyboard.press('ControlOrMeta+T')
    await expect(panes).toHaveCount(1)
    await page.waitForTimeout(4000)
    await page.keyboard.type(`docker exec -it ${NAME} sh`)
    await page.keyboard.press('Enter')
    await expect.poll(lastTerminal, { timeout: 20000 }).toMatch(/\/ # $/m)
    const input = `printf '${FAKE_PROMPT}1> '; sleep 3; printf '${FAKE_PROMPT}FAKE> '; cat\n`
    execFileSync(docker!, ['exec', '-i', NAME, 'sh', '-c', 'cat > /tmp/fake'], { input })
    await page.keyboard.type('clear; sh /tmp/fake\r')
    await expect.poll(lastTerminal, { timeout: 20000 }).toContain('1>')
    await page.waitForTimeout(500)
    await page.keyboard.type(c.before)
    await expect.poll(lastTerminal, { timeout: 20000 }).toContain('FAKE>')
    await page.waitForTimeout(300)
    await page.keyboard.type(c.typed)
    await page.keyboard.press('Enter')
    await page.waitForTimeout(500)
    await page.keyboard.press('ControlOrMeta+Shift+ArrowRight')
    await expect(panes).toHaveCount(2, { timeout: 15000 })
    // The split is one more shell in the container.
    await expect.poll(lastTerminal, { timeout: 30000 }).toMatch(/\/ #\s*$/)
    expect(await lastTerminal()).not.toContain('fuyplex-e2e-none')
    await page.screenshot({ path: 'test-results/false-prompt-split.png' })
  })

test('a line typed ahead opens the container: a split does not run what is typed there', async () => {
  const panes = page.locator('.tab-pane.active .xterm')
  await page.keyboard.press('ControlOrMeta+T')
  await expect(panes).toHaveCount(1)
  await page.waitForTimeout(4000)
  await page.keyboard.type(process.platform === 'win32' ? 'ping -n 4 127.0.0.1\r' : 'sleep 3\r')
  await page.waitForTimeout(700)
  await page.keyboard.type(`docker exec -it ${NAME} sh\r`)
  await expect.poll(lastTerminal, { timeout: 20000 }).toMatch(/\/ # $/m)
  await page.keyboard.type('docker exec -it fuyplex-e2e-none sh')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(500)
  await page.keyboard.press('ControlOrMeta+Shift+ArrowRight')
  await expect(panes).toHaveCount(2, { timeout: 15000 })
  await page.waitForTimeout(6000)
  expect(await lastTerminal()).not.toMatch(/No such container/i)
  await page.screenshot({ path: 'test-results/typed-ahead-split.png' })
})

test('Enter while lines wait: a split does not run what is typed in the container', async () => {
  const panes = page.locator('.tab-pane.active .xterm')
  await page.keyboard.press('ControlOrMeta+T')
  await expect(panes).toHaveCount(1)
  await page.waitForTimeout(4000)
  const wait = (s: number): string =>
    process.platform === 'win32' ? `ping -n ${s + 1} 127.0.0.1\r` : `sleep ${s}\r`
  await page.keyboard.type(wait(3))
  await page.waitForTimeout(500)
  await page.keyboard.type(wait(5) + `docker exec -it ${NAME} sh\r`)
  // The second one runs now, after a prompt of the shell.
  await page.waitForTimeout(4500)
  await page.keyboard.press('Enter')
  await expect.poll(lastTerminal, { timeout: 20000 }).toMatch(/\/ # $/m)
  await page.waitForTimeout(500)
  await page.keyboard.type('docker exec -it fuyplex-e2e-none sh')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(500)
  await page.keyboard.press('ControlOrMeta+Shift+ArrowRight')
  await expect(panes).toHaveCount(2, { timeout: 15000 })
  await page.waitForTimeout(6000)
  expect(await lastTerminal()).not.toMatch(/No such container/i)
})

test('Enter while lines wait: ssh typed in the container does not open a saved host', async () => {
  const panes = page.locator('.tab-pane.active .xterm')
  await page.evaluate(() =>
    window.fuyplex.saveHost({
      protocol: 'ssh',
      name: 'e2eprod',
      host: '127.0.0.1',
      port: 1,
      username: 'nobody',
      group: null,
      auth: 'password',
      keyPath: null,
      secret: 'not-used'
    } as never)
  )
  // Saved past the editor: opening the sidebar reloads the hosts.
  await page.getByRole('button', { name: 'Hosts', exact: true }).click()
  await expect(page.getByText('e2eprod', { exact: true }).first()).toBeVisible()
  await page.getByRole('button', { name: 'Hosts', exact: true }).click()
  await page.keyboard.press('ControlOrMeta+T')
  await expect(panes).toHaveCount(1)
  await page.waitForTimeout(4000)
  const wait = (s: number): string =>
    process.platform === 'win32' ? `ping -n ${s + 1} 127.0.0.1\r` : `sleep ${s}\r`
  await page.keyboard.type(wait(3))
  await page.waitForTimeout(500)
  await page.keyboard.type(wait(5) + `docker exec -it ${NAME} sh\r`)
  await page.waitForTimeout(4500)
  await page.keyboard.press('Enter')
  await expect.poll(lastTerminal, { timeout: 20000 }).toMatch(/\/ # $/m)
  await page.waitForTimeout(500)
  await page.keyboard.type('ssh e2eprod')
  await page.keyboard.press('Enter')
  // The container has no ssh: its own shell must be the one that answers.
  await expect.poll(lastTerminal, { timeout: 10000 }).toMatch(/ssh: not found/)
})

test('after Clear, a line typed ahead opens the container: a split does not run what is typed there', async () => {
  const panes = page.locator('.tab-pane.active .xterm')
  await page.keyboard.press('ControlOrMeta+T')
  await expect(panes).toHaveCount(1)
  await page.waitForTimeout(4000)
  await page.keyboard.type('echo gone\r') // at the top line there is nothing to clear
  await page.waitForTimeout(1500)
  await page.keyboard.press('ControlOrMeta+Shift+K')
  await expect.poll(lastTerminal).not.toMatch(/gone/)
  const slow = process.platform === 'win32' ? 'ping -n 4 127.0.0.1' : 'sleep 3'
  await page.keyboard.type(slow, { delay: 40 })
  await page.keyboard.press('Enter')
  await page.waitForTimeout(700)
  await page.keyboard.type(`docker exec -it ${NAME} sh\r`)
  await expect.poll(lastTerminal, { timeout: 20000 }).toMatch(/\/ # $/m)
  await page.keyboard.type('docker exec -it fuyplex-e2e-none sh', { delay: 40 })
  await page.keyboard.press('Enter')
  await page.waitForTimeout(500)
  await page.keyboard.press('ControlOrMeta+Shift+ArrowRight')
  await expect(panes).toHaveCount(2, { timeout: 15000 })
  await page.waitForTimeout(6000)
  expect(await lastTerminal()).not.toMatch(/No such container/i)

  // At the next prompt that reads, a typed command is known again: the split opens it.
  await page.keyboard.press('ControlOrMeta+T')
  await expect(panes).toHaveCount(1)
  await page.waitForTimeout(4000)
  await page.keyboard.type(process.platform === 'win32' ? 'ping -n 3 127.0.0.1\r' : 'sleep 2\r')
  await page.waitForTimeout(700)
  await page.keyboard.type('echo waited\r')
  await page.waitForTimeout(4000)
  await page.keyboard.type(`docker exec -it ${NAME} sh`, { delay: 40 })
  await page.keyboard.press('Enter')
  await expect.poll(lastTerminal, { timeout: 20000 }).toMatch(/\/ # $/m)
  await page.keyboard.press('ControlOrMeta+Shift+ArrowRight')
  await expect(panes).toHaveCount(2, { timeout: 15000 })
  await expect.poll(lastTerminal, { timeout: 20000 }).toMatch(/\/ #\s*$/)
})

test('a pasted line opens the container: a split does not run what is typed there', async () => {
  const panes = page.locator('.tab-pane.active .xterm')
  await page.keyboard.press('ControlOrMeta+T')
  await expect(panes).toHaveCount(1)
  await page.waitForTimeout(4000)
  await page.evaluate((text) => {
    const data = new DataTransfer()
    data.setData('text/plain', text)
    document.activeElement!.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })
    )
  }, `docker exec -it ${NAME} sh\n`)
  const ask = page.getByRole('dialog')
  await expect(ask).toBeVisible()
  await ask
    .getByRole('button', { name: /^Paste/ })
    .first()
    .click()
  // Where the shell takes a paste as text only, Enter runs it.
  await page.waitForTimeout(3000)
  if (!/\/ # $/m.test(await lastTerminal())) await page.keyboard.press('Enter')
  await expect.poll(lastTerminal, { timeout: 20000 }).toMatch(/\/ # $/m)
  await page.waitForTimeout(500)
  await page.keyboard.type('docker exec -it fuyplex-e2e-none sh')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(500)
  await page.keyboard.press('ControlOrMeta+Shift+ArrowRight')
  await expect(panes).toHaveCount(2, { timeout: 15000 })
  await page.waitForTimeout(6000)
  expect(await lastTerminal()).not.toMatch(/No such container/i)
})

test('Git Bash: Ctrl+J runs a line, and its prompt of two lines is known again', async () => {
  test.skip(!fs.existsSync('C:\\Program Files\\Git\\bin\\bash.exe'), 'Git Bash only')
  const panes = page.locator('.tab-pane.active .xterm')
  const none = 'docker exec -it fuyplex-e2e-none sh'
  await page.keyboard.press('ControlOrMeta+Shift+G')
  await expect(panes).toHaveCount(1)
  await expect.poll(lastTerminal, { timeout: 20000 }).toMatch(/\$ $/m)
  await page.keyboard.type(`docker exec -it ${NAME} sh`)
  await page.keyboard.press('Control+J')
  await expect.poll(lastTerminal, { timeout: 20000 }).toMatch(/\/ # $/m)
  await page.waitForTimeout(500)
  await page.keyboard.type(none)
  await page.keyboard.press('Enter')
  await page.waitForTimeout(500)
  await page.keyboard.press('ControlOrMeta+Shift+ArrowRight')
  await expect(panes).toHaveCount(2, { timeout: 15000 })
  await page.waitForTimeout(6000)
  expect(await lastTerminal()).not.toMatch(/No such container/i)

  // Enter sent to a program, then the container: the split opens it by itself.
  await page.keyboard.press('ControlOrMeta+Shift+G')
  await expect(panes).toHaveCount(1)
  await expect.poll(lastTerminal, { timeout: 20000 }).toMatch(/\$ $/m)
  await page.keyboard.type('read x\r')
  await page.waitForTimeout(500)
  await page.keyboard.type('answer\r')
  await page.waitForTimeout(1500)
  await page.keyboard.type(`docker exec -it ${NAME} sh`, { delay: 40 })
  await page.keyboard.press('Enter')
  await expect.poll(lastTerminal, { timeout: 20000 }).toMatch(/\/ # $/m)
  await page.keyboard.press('ControlOrMeta+Shift+ArrowRight')
  await expect(panes).toHaveCount(2, { timeout: 15000 })
  await expect.poll(lastTerminal, { timeout: 20000 }).toMatch(/\/ #\s*$/)
  await page.screenshot({ path: 'test-results/gitbash-split.png' })
})

test('Git Bash: ssh <saved host> from the history is known again after a container', async () => {
  test.skip(!fs.existsSync('C:\\Program Files\\Git\\bin\\bash.exe'), 'Git Bash only')
  let calls = 0
  const server = net.createServer((s) => {
    calls++
    s.destroy()
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  try {
    await page.evaluate(
      (port) =>
        window.fuyplex.saveHost({
          protocol: 'ssh',
          name: 'e2ehist',
          host: '127.0.0.1',
          port,
          username: 'nobody',
          group: null,
          auth: 'password',
          keyPath: null,
          secret: 'not-used'
        } as never),
      (server.address() as net.AddressInfo).port
    )
    await page.getByRole('button', { name: 'Hosts', exact: true }).click()
    await expect(page.getByText('e2ehist', { exact: true }).first()).toBeVisible()
    await page.getByRole('button', { name: 'Hosts', exact: true }).click()
    await page.keyboard.press('ControlOrMeta+Shift+G')
    await expect.poll(lastTerminal, { timeout: 20000 }).toMatch(/\$ $/m)
    // A prompt program that writes PS1 before every prompt, as starship does from .bashrc.
    await page.keyboard.type(`own() { PS1='own> '; }; PROMPT_COMMAND="own;$PROMPT_COMMAND"\r`)
    await expect.poll(lastTerminal, { timeout: 10000 }).toMatch(/^own> $/m)
    await page.keyboard.type('history -s "ssh e2ehist"\r')
    await page.waitForTimeout(1000)
    await page.keyboard.type(`docker exec -it ${NAME} sh\r`)
    await expect.poll(lastTerminal, { timeout: 20000 }).toMatch(/\/ # $/m)
    await page.keyboard.type('exit\r')
    await expect.poll(lastTerminal, { timeout: 10000 }).toMatch(/own>\s*$/)
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('ArrowUp')
    await expect.poll(lastTerminal, { timeout: 10000 }).toMatch(/own> ssh e2ehist\s*$/)
    await page.waitForTimeout(500)
    await page.keyboard.press('Enter')
    await expect.poll(() => calls, { timeout: 15000 }).toBeGreaterThan(0)
  } finally {
    server.close()
  }
})

test('a batch file opens the container: a split does not run what is typed there', async () => {
  test.skip(process.platform !== 'win32', 'cmd only')
  const bat = path.join(tmp, 'open.bat')
  fs.writeFileSync(bat, `docker exec -it ${NAME} sh\r\n`)
  // Another Fuyplex whose shell is cmd: with echo on it shows its prompt before `docker`.
  const dir = path.join(tmp, 'cmd')
  fs.mkdirSync(dir)
  fs.writeFileSync(
    path.join(dir, 'settings.json'),
    JSON.stringify({ restoreSession: false, shell: 'cmd.exe' })
  )
  const other = await electron.launch({
    args: ['.'],
    env: { ...process.env, FUYPLEX_USER_DATA: dir, FUYPLEX_E2E: '1' }
  })
  const main = page
  page = await other.firstWindow()
  try {
    await page.waitForSelector('.tab-pane.active .xterm', { timeout: 10000 })
    await expect.poll(lastTerminal, { timeout: 15000 }).toMatch(/^[A-Z]:\\.*>\s*$/m)
    await page.keyboard.type(`"${bat}"\r`)
    await expect.poll(lastTerminal, { timeout: 20000 }).toMatch(/\/ # $/m)
    await page.waitForTimeout(500)
    await page.keyboard.type('docker exec -it fuyplex-e2e-none sh')
    await page.keyboard.press('Enter')
    await page.waitForTimeout(500)
    await page.keyboard.press('ControlOrMeta+Shift+ArrowRight')
    await expect(page.locator('.tab-pane.active .xterm')).toHaveCount(2, { timeout: 15000 })
    await page.waitForTimeout(6000)
    expect(await lastTerminal()).not.toMatch(/No such container/i)
  } finally {
    page = main
    await other.close()
  }
})

test('a command from the history waits at the prompt of the split', async () => {
  const panes = page.locator('.tab-pane.active .xterm')
  await page.keyboard.press('ControlOrMeta+T')
  await expect(panes).toHaveCount(1)
  await page.waitForTimeout(4000)
  await page.keyboard.type(`docker exec -it ${NAME} sh\r`)
  await expect.poll(lastTerminal, { timeout: 20000 }).toMatch(/\/ # $/m)
  await page.keyboard.type('exit\r')
  await page.waitForTimeout(3000)
  await page.keyboard.press('ArrowUp')
  await page.waitForTimeout(1000)
  await page.keyboard.press('Enter')
  await page.waitForTimeout(3000)
  // Still known after a cursor key.
  for (const count of [2, 3]) {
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
