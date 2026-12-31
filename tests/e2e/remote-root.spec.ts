// `ssh <saved host>` in a local terminal, "After login" root, and splitting a root
// shell, against a throw-away Debian container. Skipped without a running Docker.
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
import { echo, sum, WIN } from '../helpers/sh'

const IMAGE = 'fuyplex-e2e-transfer'
const NAME = 'fuyplex-e2e-root-sshd'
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

/** The local shell's prompt at the end of its (trimmed) text; the server's users have their own. */
const localPrompt = WIN ? />$/ : /(?<!tester@[^\n]*)\$$/

let tmp: string
let app: ElectronApplication | null = null
let page: Page

test.skip(!dockerOk, 'Docker is not running')
test.setTimeout(120000)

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
  run(['exec', NAME, 'sh', '-c', 'echo root:r00t-pass | chpasswd; mkdir -p "/var/www/my site"'])
  const port = Number(/:(\d+)\s*$/.exec(run(['port', NAME, '22']).trim().split('\n')[0])![1])
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-e2e-root-'))
  fs.writeFileSync(path.join(tmp, 'settings.json'), JSON.stringify({ restoreSession: false }))
  app = await electron.launch({
    args: ['.'],
    env: { ...process.env, FUYPLEX_USER_DATA: tmp, FUYPLEX_E2E: '1' }
  })
  page = await app.firstWindow()
  await page.waitForSelector('.tab-pane.active .xterm', { timeout: 10000 })
  await page.evaluate(
    (p) =>
      window.fuyplex.saveHost({
        protocol: 'ssh',
        name: 'Customer',
        host: '127.0.0.1',
        port: p,
        username: 'tester',
        group: null,
        auth: 'password',
        keyPath: null,
        secret: 'pa55-transfer',
        elevate: 'su',
        rootSecret: 'r00t-pass'
      } as never),
    port
  )
  // Saved past the editor, so the window is told by hand: opening the sidebar reloads the hosts.
  await page.getByRole('button', { name: 'Hosts', exact: true }).click()
  await expect(page.getByText('Customer', { exact: true }).first()).toBeVisible()
  await page.getByRole('button', { name: 'Hosts', exact: true }).click()
  await page.locator('.tab-pane.active .xterm').click()
})

test.afterAll(async () => {
  await app?.close()
  rm()
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
})

/** Text of every terminal, in the order they were opened. */
const texts = (): Promise<string[]> =>
  page.evaluate(() =>
    [...window.__fuyplexTerms!.values()].map((t) => {
      const b = t.buffer.active
      return Array.from(
        { length: b.length },
        (_, i) => b.getLine(i)?.translateToString(true) ?? ''
      ).join('\n')
    })
  )
const last = async (): Promise<string> => (await texts()).at(-1)!.trimEnd()
const enter = async (line: string): Promise<void> => {
  await page.keyboard.type(line)
  await page.keyboard.press('Enter')
}
const sshConnections = (): number =>
  Number(run(['exec', NAME, 'sh', '-c', 'cat /proc/[0-9]*/comm | grep -c "^sshd-session"']))

test('ssh <name> connects as root in the pane, a split keeps root and folder, exit goes back', async () => {
  await expect.poll(last, { timeout: 30000 }).toMatch(localPrompt)
  const local = await last()
  await enter('ssh customer')
  await expect(page.getByRole('dialog', { name: 'New host key' })).toBeVisible({ timeout: 20000 })
  await page.waitForTimeout(500) // prompt dialogs ignore input for 400 ms
  await page.getByRole('button', { name: 'Trust and connect' }).click()
  await expect.poll(last, { timeout: 30000 }).toMatch(/root@[^\n]*#$/)
  expect(await last()).not.toContain('r00t-pass')
  await expect(page.locator('.tab.active')).toContainText('Customer')
  const before = sshConnections()

  // Straight to the prompt: no login text, no question of su, an empty screen.
  expect(await last()).toMatch(/^root@[^\n]*#$/)

  await enter('cd "/var/www/my site"')
  await expect.poll(last).toMatch(/my site#$/)
  await page.keyboard.press('Control+Shift+ArrowRight')
  await expect.poll(async () => (await texts()).length).toBe(3)
  await expect.poll(last, { timeout: 30000 }).toMatch(/root@[^\n]*\/var\/www\/my site#$/)
  expect(await last()).toMatch(/^root@[^\n]*#$/)
  await enter('id -un; pwd')
  await expect.poll(last).toMatch(/\nroot\n\/var\/www\/my site\n/)
  expect(sshConnections()).toBe(before)
  await page.screenshot({ path: test.info().outputPath('split.png') })

  // Leaving root and then the login shell closes the split, then uncovers the local terminal.
  await enter('exit')
  await expect.poll(last).toMatch(/tester@[^\n]*\$$/)
  await enter('exit')
  await expect(page.locator('.tab-pane.active .pane')).toHaveCount(1)
  await page.locator('.terminal-host:not(.covered) .xterm').click()
  await enter('exit')
  await expect.poll(last).toMatch(/tester@[^\n]*\$$/)
  await enter('exit')
  await expect(page.locator('.terminal-host')).toHaveCount(1)
  await expect.poll(async () => (await texts()).length).toBe(1)
  expect(await last()).toContain(local.split('\n')[0])
  await enter(echo(`back-${sum(1, 1)}`))
  await expect.poll(last).toMatch(/\nback-2\n/)
  await expect(page.locator('.tab.active')).not.toContainText('Customer')
})

test('a name that is not saved, or options, run the real ssh', async () => {
  await enter('ssh -V customer')
  await expect.poll(last, { timeout: 20000 }).toMatch(/OpenSSH_/)
  await expect(page.locator('.terminal-host')).toHaveCount(1)
})

test('ssh <name> works from a WSL shell too', async () => {
  const shells = await page.evaluate(() => window.fuyplex.listShells())
  const wsl = shells.find((s) => s.id === 'wsl')
  test.skip(!wsl, 'WSL is not installed')
  await page.getByRole('button', { name: 'Choose terminal' }).click()
  await page
    .locator('.shell-menu button:not([aria-label])', { hasText: wsl!.label })
    .first()
    .click()
  await expect.poll(async () => (await texts()).length).toBe(2)
  await expect.poll(last, { timeout: 60000 }).toMatch(/\S/)
  await enter('echo wsl-$((40+2))')
  await expect.poll(last, { timeout: 30000 }).toMatch(/\nwsl-42\n[^\n]*\S/)
  // The host key is trusted by now: straight to root.
  await enter('ssh customer')
  await expect.poll(last, { timeout: 30000 }).toMatch(/root@[^\n]*#$/)
  await enter('exit')
  await expect.poll(last).toMatch(/tester@[^\n]*\$$/)
  await enter('exit')
  await expect(page.locator('.tab-pane.active .terminal-host')).toHaveCount(1)
  await enter('echo again-$((1+1))')
  await expect.poll(last).toMatch(/\nagain-2\n/)
})

test('the way in is shown when the clean start is switched off, and after a wrong password', async () => {
  const host = await page.evaluate(async () => (await window.fuyplex.listHosts())[0])
  const open = async (): Promise<void> => {
    const n = (await texts()).length
    await page.keyboard.press('Control+t')
    await expect.poll(async () => (await texts()).length).toBe(n + 1)
    await expect.poll(last, { timeout: 30000 }).toMatch(localPrompt)
    await enter('ssh customer')
  }
  const clean = (cleanLogin: boolean): Promise<unknown> =>
    page.evaluate(
      async (v) =>
        window.fuyplex.saveSettings({ ...(await window.fuyplex.getSettings()), cleanLogin: v }),
      cleanLogin
    )
  await clean(false)
  await open()
  await expect.poll(last, { timeout: 30000 }).toMatch(/root@[^\n]*#$/)
  expect(await last()).toMatch(/connecting[\s\S]*Password:/)
  await clean(true)
  await page.evaluate(
    (h) => window.fuyplex.saveHost({ ...h, rootSecret: 'wrong-pass' } as never),
    host
  )
  await open()
  await expect
    .poll(last, { timeout: 30000 })
    .toMatch(/Authentication failure[\s\S]*tester@[^\n]*\$$/)
})

test('Ctrl+C stops a flood at once, and a large paste arrives whole', async () => {
  await page.evaluate(async () => {
    const host = (await window.fuyplex.listHosts())[0]
    await window.fuyplex.saveHost({ ...host, rootSecret: 'r00t-pass' } as never)
  })
  const n = (await texts()).length
  await page.keyboard.press('Control+t')
  await expect.poll(async () => (await texts()).length).toBe(n + 1)
  await expect.poll(last, { timeout: 30000 }).toMatch(localPrompt)
  await enter('ssh customer')
  await expect.poll(last, { timeout: 30000 }).toMatch(/root@[^\n]*#$/)

  await enter('yes flood')
  await expect.poll(last).toMatch(/flood\nflood\nflood/)
  await page.waitForTimeout(4000)
  const from = Date.now()
  await page.keyboard.press('Control+c')
  await expect.poll(last, { timeout: 30000, intervals: [100] }).toMatch(/root@[^\n]*#$/)
  // Was 22 s while everything already sent still had to be drawn; now under one.
  expect(Date.now() - from).toBeLessThan(5000)

  const size = 1_500_000
  await enter(`clear; stty -echo; echo ready; head -c ${size} | wc -c; stty echo`)
  await expect.poll(last).toMatch(/ready$/)
  await page.evaluate((bytes) => {
    const data = new DataTransfer()
    data.setData('text/plain', ('x'.repeat(99) + '\n').repeat(bytes / 100))
    const areas = document.querySelectorAll('.tab-pane.active .xterm-helper-textarea')
    areas[areas.length - 1].dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })
    )
  }, size)
  await page.waitForTimeout(500) // dialogs ignore input for a moment
  await page.getByRole('button', { name: 'Paste', exact: true }).click()
  await expect.poll(last, { timeout: 60000 }).toMatch(new RegExp(`\\n${size}\\n`))
})

test('tmux: panes, colours and resizing; detaching brings the shell back as it was', async () => {
  const screen = (): Promise<string[]> =>
    page.evaluate(() => {
      const t = [...window.__fuyplexTerms!.values()].at(-1)!
      const b = t.buffer.active
      return Array.from(
        { length: t.rows },
        (_, i) => b.getLine(b.viewportY + i)?.translateToString(true) ?? ''
      )
    })
  await enter('clear; echo before-tmux')
  await expect.poll(last).toMatch(/before-tmux\n[^\n]*#$/)
  await enter('tmux -f /dev/null new -s e2e')
  await expect.poll(async () => (await screen()).at(-1)).toMatch(/^\[e2e\]/)
  await page.keyboard.press('Control+b')
  await page.keyboard.type('%')
  const divided = async (): Promise<number> =>
    (await screen()).slice(0, -1).filter((l) => l.includes('│')).length
  const rows = (): Promise<number> =>
    page.evaluate(() => [...window.__fuyplexTerms!.values()].at(-1)!.rows)
  await expect.poll(divided).toBe((await rows()) - 1)
  await enter("printf '\\033[38;2;10;200;90mtrue-colour\\033[0m\\n'; tput colors; echo $TERM")
  await expect
    .poll(async () => (await screen()).join('\n'))
    .toMatch(/true-colour[\s\S]*(tmux|screen)/)

  const wide = await app!.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0]
    const b = w.getBounds()
    w.setBounds({ ...b, width: b.width - 220, height: b.height - 120 })
    return b
  })
  await page.waitForTimeout(700)
  // The status line is the last row again and the divider spans the new height.
  await expect.poll(async () => (await screen()).at(-1)).toMatch(/^\[e2e\]/)
  await expect.poll(divided).toBe((await rows()) - 1)
  await page.screenshot({ path: test.info().outputPath('tmux.png') })
  await app!.evaluate(({ BrowserWindow }, b) => BrowserWindow.getAllWindows()[0].setBounds(b), wide)

  await page.keyboard.press('Control+b')
  await page.keyboard.type('d')
  await expect.poll(last).toMatch(/before-tmux\n[\s\S]*\[detached[^\n]*\n[^\n]*#$/)
  await enter('tmux kill-server')
})

/** Opens a new tab and connects to a saved host by name from its local shell. */
const connect = async (name: string): Promise<void> => {
  const n = (await texts()).length
  await page.keyboard.press('Control+t')
  await expect.poll(async () => (await texts()).length).toBe(n + 1)
  await expect.poll(last, { timeout: 30000 }).toMatch(localPrompt)
  await enter(`ssh ${name}`)
  await expect.poll(last, { timeout: 30000 }).toMatch(/root@[^\n]*#$/)
}

test('sudo: root from the start, with the character set of the user', async () => {
  run(['exec', NAME, 'sh', '-c', 'echo LANG=C.UTF-8 > /etc/default/locale; adduser tester sudo'])
  await page.evaluate(async () => {
    const [host] = await window.fuyplex.listHosts()
    await window.fuyplex.saveHost({
      ...host,
      id: undefined,
      name: 'Sudoer',
      secret: 'pa55-transfer',
      // No root password of its own: sudo gets the login password.
      elevate: 'sudo'
    } as never)
  })
  await page.getByRole('button', { name: 'Hosts', exact: true }).click()
  await expect(page.getByText('Sudoer', { exact: true }).first()).toBeVisible()
  await page.getByRole('button', { name: 'Hosts', exact: true }).click()
  await connect('sudoer')
  expect(await last()).toMatch(/^root@[^\n]*#$/)
  await enter('id -un; locale charmap; touch /tmp/şğı; ls -1 /tmp')
  await expect.poll(last).toMatch(/\nroot\nUTF-8\n[\s\S]*\nşğı\n/)
})

test('an SSH tab moves to a new window with its connection, root and folder', async () => {
  await connect('customer')
  await enter('cd "/var/www/my site"; KEEP=still; seq 300')
  await expect.poll(last).toMatch(/\n300\n[^\n]*my site#$/)
  const before = sshConnections()
  const opened = app!.waitForEvent('window')
  await page.keyboard.press('Control+k')
  await page.locator('.palette-input').fill('Move tab to new window')
  await page.keyboard.press('Enter')
  const main = page
  page = await opened
  try {
    await page.waitForSelector('.tab-pane.active .terminal-host:not(.covered) .xterm')
    await expect.poll(last).toMatch(/\n1\n2\n3\n[\s\S]*\n300\n[^\n]*my site#$/)
    await page.locator('.terminal-host:not(.covered) .xterm').click()
    await enter('echo $KEEP-$((40+2)); pwd')
    await expect.poll(last).toMatch(/\nstill-42\n\/var\/www\/my site\n/)
    expect(sshConnections()).toBe(before)
    await page.screenshot({ path: test.info().outputPath('moved-ssh.png') })
    // Back to the local shell it was started from.
    await enter('exit')
    await expect.poll(last).toMatch(/tester@[^\n]*\$$/)
    await enter('exit')
    await expect(page.locator('.terminal-host')).toHaveCount(1)
    await enter(echo(`back-${sum(1, 1)}`))
    await expect.poll(last).toMatch(/\nback-2\n/)
  } finally {
    await page.close().catch(() => undefined)
    page = main
    await page.bringToFront()
    await page.locator('.tab-pane.active .terminal-host:not(.covered) .xterm').last().click()
  }
})

test('the history of a server tab comes back after a restart, above its new prompt', async () => {
  await app!.close()
  for (const f of fs.readdirSync(tmp)) if (/^session/.test(f)) fs.rmSync(path.join(tmp, f))
  fs.writeFileSync(path.join(tmp, 'settings.json'), JSON.stringify({ restoreSession: true }))
  const launch = async (): Promise<void> => {
    app = await electron.launch({
      args: ['.'],
      env: { ...process.env, FUYPLEX_USER_DATA: tmp, FUYPLEX_E2E: '1' }
    })
    page = await app.firstWindow()
    await page.waitForSelector('.tab-pane.active .xterm', { timeout: 10000 })
  }
  await launch()
  await expect.poll(last, { timeout: 30000 }).toMatch(localPrompt)
  await page.keyboard.press('Control+k')
  await page.locator('.palette-input').fill('Customer')
  await page.keyboard.press('Enter')
  // Playwright starts a fresh worker (and profile) after a failed test. This
  // scenario must also work on its own; trust the disposable server on first use.
  const keyDialog = page.getByRole('dialog', { name: 'New host key' })
  await expect
    .poll(async () => (await keyDialog.isVisible()) || /root@[^\n]*#$/.test(await last()), {
      timeout: 30000
    })
    .toBe(true)
  if (await keyDialog.isVisible()) {
    await page.waitForTimeout(500) // prompt dialogs ignore input for 400 ms
    await page.getByRole('button', { name: 'Trust and connect' }).click()
  }
  await expect.poll(last, { timeout: 30000 }).toMatch(/root@[^\n]*#$/)
  const known = fs.readFileSync(path.join(tmp, 'known_hosts'), 'utf8')
  expect(known).toMatch(/127\.0\.0\.1:\d+ SHA256:/)
  await enter('echo kept-$((40+2))')
  await expect.poll(last).toMatch(/\nkept-42\n[^\n]*#$/)
  await app!.close()
  await launch()
  await expect
    .poll(last, { timeout: 30000 })
    .toMatch(/kept-42\nroot@[^\n]*# ?\n\[fuyplex\] restored from the last run\nroot@[^\n]*#$/)
  await expect(page.getByRole('dialog', { name: 'New host key' })).toHaveCount(0)
  expect(fs.readFileSync(path.join(tmp, 'known_hosts'), 'utf8')).toBe(known)
  await page.screenshot({ path: test.info().outputPath('restored-ssh.png') })
})
