// QA only: launch the real distribution binary without Electron debug switches.
// A disposable bash profile proves that the application spawned an interactive PTY
// and that command output reached Fuyplex's own session log.
'use strict'
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { randomUUID } = require('node:crypto')
const { setTimeout: sleep } = require('node:timers/promises')

async function main() {
  if (!['linux', 'darwin'].includes(process.platform)) throw Error('Linux/macOS only')
  const executable = path.resolve(process.argv[2] || '')
  const label = process.argv[3]
  if (!label || !fs.statSync(executable).isFile()) throw Error('Package executable missing')
  const base = fs.realpathSync(process.env.RUNNER_TEMP || os.tmpdir())
  const root = fs.mkdtempSync(path.join(base, 'fuyplex-package-smoke-'))
  const home = path.join(root, 'home')
  const profile = path.join(root, 'profile')
  const logs = path.join(root, 'logs')
  const proof = path.join(root, 'pty-proof')
  const marker = 'FUYPLEX_PACKAGE_SMOKE_' + randomUUID().replace(/-/g, '')
  let app
  let spawnError
  let stderr = ''
  try {
    for (const dir of [home, profile, logs]) fs.mkdirSync(dir, { mode: 0o700 })
    fs.writeFileSync(path.join(profile, 'onboarding.json'), JSON.stringify({ welcomeDone: true }))
    fs.writeFileSync(
      path.join(profile, 'settings.json'),
      JSON.stringify({
        shell: '/bin/bash',
        restoreSession: false,
        restoreHistory: false,
        globalHotkeyEnabled: false,
        confirmClose: false,
        defaultStartDir: home,
        sessionLogging: true,
        logDir: logs,
        logRetention: 'never',
        redactLogs: false,
        castRecording: false,
        errorReports: false
      })
    )
    const startup = [
      'if [[ $- == *i* ]] && [ -t 0 ] && [ -t 1 ]; then',
      '  printf "%s\\n" "$FUYPLEX_SMOKE_MARKER" > "$FUYPLEX_SMOKE_PROOF"',
      '  printf "%s\\n" "$FUYPLEX_SMOKE_MARKER"',
      'fi',
      "PS1='smoke$ '",
      ''
    ].join('\n')
    fs.writeFileSync(path.join(home, '.bashrc'), startup, { mode: 0o600 })
    fs.writeFileSync(path.join(home, '.bash_profile'), '. "$HOME/.bashrc"\n', { mode: 0o600 })
    const env = {
      ...process.env,
      HOME: home,
      SHELL: '/bin/bash',
      XDG_CONFIG_HOME: path.join(root, 'config'),
      XDG_DATA_HOME: path.join(root, 'data'),
      XDG_CACHE_HOME: path.join(root, 'cache'),
      FUYPLEX_USER_DATA: profile,
      FUYPLEX_SMOKE_PROOF: proof,
      FUYPLEX_SMOKE_MARKER: marker,
      BASH_SILENCE_DEPRECATION_WARNING: '1'
    }
    for (const key of [
      'ELECTRON_RENDERER_URL',
      'ELECTRON_RUN_AS_NODE',
      'NODE_OPTIONS',
      'FUYPLEX_E2E',
      'FUYPLEX_E2E_KEYRING',
      'FUYPLEX_E2E_WELCOME',
      'GH_TOKEN',
      'GITHUB_TOKEN',
      'ZDOTDIR',
      'BASH_ENV',
      'ENV'
    ])
      delete env[key]
    app = spawn(executable, [], {
      cwd: root,
      env,
      detached: true,
      stdio: ['ignore', 'ignore', 'pipe']
    })
    app.on('error', (err) => {
      spawnError = err
    })
    app.stderr.on('data', (data) => {
      stderr = (stderr + data).slice(-4000)
    })
    const deadline = Date.now() + 45000
    while (Date.now() < deadline) {
      if (spawnError) throw spawnError
      if (app.exitCode !== null || app.signalCode !== null)
        throw Error('Package exited before PTY proof')
      const ptyProof = fs.existsSync(proof) && fs.readFileSync(proof, 'utf8').trim() === marker
      const logged = fs
        .readdirSync(logs)
        .filter((name) => name.endsWith('.log'))
        .some((name) => fs.readFileSync(path.join(logs, name), 'utf8').includes(marker))
      if (ptyProof && logged) {
        await sleep(1000)
        if (app.exitCode !== null || app.signalCode !== null)
          throw Error('Package exited after PTY proof')
        console.log(
          'PACKAGE_SMOKE_PASS ' +
            label +
            ': interactive PTY + command output in session log; ' +
            process.platform +
            '/' +
            process.arch
        )
        return
      }
      await sleep(250)
    }
    throw Error('PTY command output proof timed out')
  } catch (err) {
    console.error('PACKAGE_SMOKE_FAIL ' + label + ': ' + err.message)
    if (stderr) console.error(stderr)
    throw err
  } finally {
    if (app?.pid) {
      try {
        process.kill(-app.pid, 'SIGTERM')
      } catch {
        /* process already ended */
      }
      await sleep(1200)
      try {
        process.kill(-app.pid, 'SIGKILL')
      } catch {
        /* process already ended */
      }
    }
    const resolved = fs.realpathSync(root)
    if (
      path.dirname(resolved) === base &&
      path.basename(resolved).startsWith('fuyplex-package-smoke-')
    ) {
      fs.rmSync(resolved, { recursive: true, force: true })
    }
  }
}
main().catch(() => {
  process.exitCode = 1
})
