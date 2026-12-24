import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { runAdminBroker } from './sessions/adminBroker'
import { requireProgram } from './programPath'
import { loadNodePty } from './sessions/pty'
import { DEBUG_SWITCHES } from './testHooks'
import { ADMIN_PROFILE_PREFIX } from './adminProfiles'

/** Entry of the elevated helper (see sessions/elevatedPty.ts). */
export function startBroker(): void {
  if (app.isPackaged && DEBUG_SWITCHES.some((s) => app.commandLine.hasSwitch(s))) {
    process.exit(1)
  }
  // A throwaway profile: the elevated copy never writes into the user's Fuyplex folder,
  // which would leave files there that the normal app cannot change.
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), ADMIN_PROFILE_PREFIX))
  app.setPath('userData', profile)
  app.disableHardwareAcceleration()
  void runAdminBroker(process.argv, (spec) =>
    loadNodePty().spawn(requireProgram(spec.file), spec.args, {
      name: 'xterm-256color',
      cols: spec.cols,
      rows: spec.rows,
      cwd: spec.cwd,
      env: spec.env
    })
  ).then((code) => {
    try {
      fs.rmSync(profile, { recursive: true, force: true })
    } catch {
      /* still held by Chromium: removed when the app starts (adminProfiles.ts) */
    }
    // The shell is gone and the pipe is closed. A normal exit can hang on the closed
    // pseudo console (and app.exit does nothing before 'ready'), so the broker ends
    // itself outright; Chromium's helper processes follow their parent.
    setTimeout(() => process.kill(process.pid, 'SIGKILL'), code === 0 ? 200 : 0)
  })
}
