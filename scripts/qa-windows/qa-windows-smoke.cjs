'use strict'
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawn, spawnSync } = require('node:child_process')
const { randomUUID } = require('node:crypto')
const { setTimeout: sleep } = require('node:timers/promises')

async function main() {
  if (process.platform !== 'win32' || process.env.GITHUB_ACTIONS !== 'true') {
    throw new Error('Disposable Windows CI only')
  }
  const exe = path.resolve(process.argv[2])
  const label = process.argv[3]
  const base = fs.realpathSync(process.env.RUNNER_TEMP || os.tmpdir())
  const root = fs.mkdtempSync(path.join(base, 'fuyplex-windows-smoke-'))
  const home = path.join(root, 'home')
  const profile = path.join(root, 'profile')
  const logs = path.join(root, 'logs')
  const tmp = path.join(root, 'tmp')
  const appdata = path.join(root, 'appdata')
  const local = path.join(root, 'local')
  for (const dir of [home, profile, logs, tmp, appdata, local]) fs.mkdirSync(dir)
  const marker = 'FUYPLEX_WIN_SMOKE_' + randomUUID().replace(/-/g, '')
  const proof = path.join(root, 'pty-proof.txt')
  const bash = path.join(process.env.ProgramFiles, 'Git', 'bin', 'bash.exe')
  if (!fs.existsSync(bash)) throw new Error('Git Bash missing')
  fs.writeFileSync(path.join(profile, 'onboarding.json'), JSON.stringify({ welcomeDone: true }))
  fs.writeFileSync(path.join(profile, 'settings.json'), JSON.stringify({
    shell: bash, restoreSession: false, restoreHistory: false, globalHotkeyEnabled: false,
    confirmClose: false, defaultStartDir: home, sessionLogging: true, logDir: logs,
    logRetention: 'never', redactLogs: false, castRecording: false, errorReports: false
  }))
  const startup = [
    'if [[ $- == *i* ]] && [ -t 0 ] && [ -t 1 ]; then',
    '  printf "%s\\n" "$FUYPLEX_SMOKE_MARKER" > "$FUYPLEX_SMOKE_PROOF"',
    '  printf "%s\\n" "$FUYPLEX_SMOKE_MARKER"',
    'fi', 'PS1="smoke$ "', ''
  ].join('\n')
  fs.writeFileSync(path.join(home, '.bashrc'), startup)
  fs.writeFileSync(path.join(home, '.bash_profile'), '. "$HOME/.bashrc"\n')
  const env = {
    ...process.env, HOME: home.replace(/\\/g, '/'), USERPROFILE: home, APPDATA: appdata,
    LOCALAPPDATA: local, TEMP: tmp, TMP: tmp, FUYPLEX_USER_DATA: profile,
    FUYPLEX_SMOKE_MARKER: marker, FUYPLEX_SMOKE_PROOF: proof.replace(/\\/g, '/')
  }
  for (const k of ['ELECTRON_RENDERER_URL','ELECTRON_RUN_AS_NODE','NODE_OPTIONS','FUYPLEX_E2E',
    'FUYPLEX_E2E_KEYRING','FUYPLEX_E2E_WELCOME','GH_TOKEN','GITHUB_TOKEN','BASH_ENV','ENV']) delete env[k]
  let child, err = '', spawnError
  try {
    child = spawn(exe, [], { cwd: root, env, windowsHide: true, stdio: ['ignore','ignore','pipe'] })
    child.on('error', (e) => { spawnError = e })
    child.stderr.on('data', (d) => { err = (err + d).slice(-2500) })
    const start = Date.now()
    while (Date.now() - start < 90000) {
      if (spawnError) throw spawnError
      if (child.exitCode !== null) throw new Error('Exited before proof: ' + child.exitCode)
      const proven = fs.existsSync(proof) && fs.readFileSync(proof,'utf8').trim() === marker
      const logged = fs.readdirSync(logs).filter((n) => n.endsWith('.log'))
        .some((n) => fs.readFileSync(path.join(logs,n),'utf8').includes(marker))
      if (proven && logged) {
        await sleep(750)
        if (child.exitCode !== null) throw new Error('Exited after proof')
        console.log('PACKAGE_SMOKE_PASS ' + label + ' interactive PTY + session log')
        return
      }
      await sleep(250)
    }
    throw new Error('PTY and session log proof timed out')
  } catch(e) {
    console.error('PACKAGE_SMOKE_FAIL '+label+' '+e.message)
    if (err) console.error(err)
    throw e
  } finally {
    if (child?.pid && child.exitCode === null) {
      spawnSync('taskkill.exe',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'})
    }
    await sleep(1000)
    if (path.dirname(root) === base && path.basename(root).startsWith('fuyplex-windows-smoke-')) {
      fs.rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:200})
    }
  }
}
main().catch((e) => { console.error(e.message); process.exitCode=1 })
