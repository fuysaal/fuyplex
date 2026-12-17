import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

export const WSL_EXE = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'wsl.exe')

/**
 * True only on Windows with a WSL distribution that actually starts. CI runners ship
 * wsl.exe without any distribution, so the file existing is not enough.
 */
export function wslReady(): boolean {
  if (process.platform !== 'win32' || !fs.existsSync(WSL_EXE)) return false
  const r = spawnSync(WSL_EXE, ['-e', 'true'], { timeout: 30_000, windowsHide: true })
  return r.status === 0
}
