import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { Server, utils, type Connection } from 'ssh2'
import { KnownHosts, fingerprint } from '../../src/main/store/knownHosts'

interface Result {
  code: number
  stdout: string
  stderr: string
}
const call = (profile: string, args: string[], ship = false): Promise<Result> =>
  new Promise((resolve) => {
    execFile(
      ship ? process.env.FUYPLEX_TEST_PACKAGED_CLI! : process.execPath,
      ship ? args : [path.resolve('out/main/cliEntry.js'), ...args],
      {
        env: { ...process.env, FUYPLEX_CLI_PROFILE: profile },
        windowsHide: true,
        timeout: 15_000
      },
      (err, stdout, stderr) =>
        resolve({ code: typeof err?.code === 'number' ? err.code : err ? 125 : 0, stdout, stderr })
    )
  })

test('local CLI runs through the existing unlocked app and refuses locked, closed and unapproved hosts', async () => {
  test.setTimeout(90000)
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-cli-e2e-'))
  const secret = 'local-fixture-password'
  let k = utils.generateKeyPairSync('ed25519')
  for (let i = 0; i < 10 && utils.parseKey(k.public) instanceof Error; i++)
    k = utils.generateKeyPairSync('ed25519')
  const pub = utils.parseKey(k.public)
  if (pub instanceof Error) throw pub
  const conns: Connection[] = []
  const commands: string[] = []
  const server = new Server({ hostKeys: [k.private] }, (conn) => {
    conns.push(conn)
    conn.on('error', () => {})
    conn.on('authentication', (ctx) => {
      if (ctx.method === 'password' && ctx.password === secret && ctx.username === 'fixture')
        ctx.accept()
      else ctx.reject(['password'])
    })
    conn.on('ready', () =>
      conn.on('session', (accept) => {
        const session = accept()
        session.on('pty', (_accept, reject) => reject?.())
        session.on('exec', (accept, _reject, info) => {
          commands.push(info.command)
          const channel = accept()
          channel.write('fixture-stdout\n')
          channel.stderr.write('fixture-stderr\n')
          channel.exit(7)
          channel.end()
        })
      })
    )
  })
  let app: ElectronApplication | undefined
  let packaged: ChildProcess | undefined
  try {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const addr = server.address()
    if (typeof addr === 'string' || addr === null) throw new Error('No loopback port')
    new KnownHosts(path.join(profile, 'known_hosts')).trust(
      '127.0.0.1',
      addr.port,
      fingerprint(pub.getPublicSSH())
    )
    expect((await call(profile, ['hosts', '--json'])).code).toBe(125)
    fs.writeFileSync(path.join(profile, 'settings.json'), JSON.stringify({ restoreSession: false }))
    const launchDev = (): Promise<ElectronApplication> =>
      electron.launch({
        args: ['.'],
        env: { ...process.env, FUYPLEX_USER_DATA: profile, FUYPLEX_E2E: '1' }
      })
    app = await launchDev()
    let page = await app.firstWindow()
    await page.waitForSelector('.tab-pane.active .xterm')
    expect((await call(profile, ['hosts', '--json'])).code).toBe(125)
    const host = await page.evaluate(
      async (p) =>
        window.fuyplex.saveHost({
          name: 'CLI fixture',
          host: '127.0.0.1',
          port: p.port,
          username: 'fixture',
          group: null,
          auth: 'password',
          keyPath: null,
          secret: p.secret
        }),
      { port: addr.port, secret }
    )
    await page.locator('.titlebar').getByRole('button', { name: 'Settings' }).click()
    const settings = page.getByRole('dialog', { name: 'Settings' })
    await settings.getByRole('button', { name: 'Features', exact: true }).click()
    await settings.getByLabel('Local command-line automation (CLI)', { exact: true }).check()
    await settings.getByLabel('Allow CLI: CLI fixture', { exact: true }).check()
    await settings.getByRole('button', { name: 'Save', exact: true }).click()
    await page.keyboard.press('Escape')
    const listed = await call(profile, ['hosts', '--json'])
    expect(listed.code, JSON.stringify(listed)).toBe(0)
    expect(JSON.parse(listed.stdout)).toEqual([{ id: host.id, name: 'CLI fixture' }])
    expect(listed.stdout).not.toContain(secret)
    expect((await call(profile, ['exec', 'other', '--', 'whoami'])).code).toBe(125)
    const result = await call(profile, ['exec', 'CLI fixture', '--', 'whoami'])
    expect(result).toEqual({ code: 7, stdout: 'fixture-stdout\n', stderr: 'fixture-stderr\n' })
    expect(commands).toEqual(["'whoami'"])
    expect(app.windows()).toHaveLength(1)
    const audit = fs.readFileSync(path.join(profile, 'cli-local', 'audit.jsonl'), 'utf8')
    expect(audit).not.toContain(secret)
    expect(audit).not.toContain('fixture-stdout')
    expect(audit).not.toContain('whoami')
    expect(audit).toContain('commandHmacSha256')
    const packagedPath = process.env.FUYPLEX_TEST_PACKAGED_APP
    if (packagedPath) {
      // Packaged builds disable Node inspector fuses deliberately. Playwright's
      // electron.launch cannot attach to that debugger. Seed an isolated profile
      // with the dev app, then exercise the unmodified shipped executable.
      await app.close()
      app = undefined
      packaged = spawnPackaged(packagedPath, profile)
      await expect
        .poll(
          async () => {
            if (packaged?.exitCode !== null || packaged?.signalCode !== null)
              throw new Error('Packaged app exited during startup')
            return await call(profile, ['hosts', '--json'], true)
          },
          { timeout: 20000 }
        )
        .toMatchObject({ code: 0 })
      const packagedList = await call(profile, ['hosts', '--json'], true)
      expect(JSON.parse(packagedList.stdout)).toEqual([{ id: host.id, name: 'CLI fixture' }])
      expect((await call(profile, ['exec', 'other', '--', 'whoami'], true)).code).toBe(125)
      expect(await call(profile, ['exec', 'CLI fixture', '--', 'whoami'], true)).toEqual({
        code: 7,
        stdout: 'fixture-stdout\n',
        stderr: 'fixture-stderr\n'
      })
      expect(commands).toEqual(["'whoami'", "'whoami'"])
      await stopPackaged(packaged)
      packaged = undefined
      expect((await call(profile, ['hosts', '--json'], true)).code).toBe(125)
      app = await launchDev()
      page = await app.firstWindow()
      await page.waitForSelector('.tab-pane.active .xterm')
    }
    const dispatched = commands.length
    await page.evaluate(async () => {
      await window.fuyplex.setMasterPassword(null, 'fixture-only-master-password')
      await window.fuyplex.lockNow()
    })
    expect((await call(profile, ['exec', 'CLI fixture', '--', 'whoami'])).code).toBe(125)
    expect(commands).toHaveLength(dispatched)
    await app.close()
    app = undefined
    expect((await call(profile, ['hosts', '--json'])).code).toBe(125)
  } finally {
    await stopPackaged(packaged)
    await app?.close()
    for (const conn of conns) conn.end()
    await new Promise<void>((resolve) => server.close(() => resolve()))
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
  }
})

// Never enable the inspector. The default is a normal sandboxed release launch.
// Docker's default seccomp policy blocks nested Chromium namespaces; use the
// same test-only sandbox exception Playwright uses, only in the disposable QA container.
function spawnPackaged(executable: string, profile: string): ChildProcess {
  const child = spawn(
    executable,
    process.platform === 'linux'
      ? [
          '--password-store=gnome-libsecret',
          ...(process.env.FUYPLEX_TEST_PACKAGED_IN_CONTAINER === '1' ? ['--no-sandbox'] : [])
        ]
      : [],
    {
      env: { ...process.env, FUYPLEX_USER_DATA: profile },
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'pipe']
    }
  )
  child.stderr?.on('data', (data: Buffer) => process.stderr.write(data))
  child.on('error', (error) => process.stderr.write(String(error)))
  return child
}

async function stopPackaged(child: ChildProcess | undefined): Promise<void> {
  if (!child || child.exitCode !== null || child.signalCode !== null) return
  const ended = new Promise<boolean>((resolve) => child.once('exit', () => resolve(true)))
  const waitForExit = (ms: number): Promise<boolean> =>
    Promise.race([
      ended,
      new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => resolve(false), ms)
        timer.unref()
      })
    ])
  child.kill()
  if (await waitForExit(3000)) return
  // The fixture owns this child. Linux Electron may not exit on SIGTERM.
  // Force only that isolated process to exit, then assert the CLI fails closed.
  child.kill('SIGKILL')
  if (!(await waitForExit(10000))) throw new Error('Packaged fixture child did not exit')
}
