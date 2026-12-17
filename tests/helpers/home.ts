import fs from 'node:fs'
import path from 'node:path'

/**
 * Linux / macOS: start files for a test home so bash shows a plain
 * `user@host:dir$ ` prompt whatever the system's own files set. macOS starts
 * shells as login shells, and a login bash reads .bash_profile, not .bashrc.
 */
export function writePlainBashHome(home: string): void {
  fs.mkdirSync(home, { recursive: true })
  fs.writeFileSync(path.join(home, '.bashrc'), "PS1='\\u@\\h:\\w\\$ '\n")
  fs.writeFileSync(path.join(home, '.bash_profile'), '. ~/.bashrc\n')
}
