import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/**
 * Linux / macOS: the app's terminals run the developer's own login shell and
 * dotfiles (custom prompts, oh-my-zsh), which tests cannot predict. Give every
 * run a fresh, empty home and plain bash. Windows tests set USERPROFILE per spec.
 */
export default function globalSetup(): void {
  if (process.platform === 'win32') return
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-e2e-home-'))
  fs.writeFileSync(path.join(home, '.bashrc'), "PS1='\\u@\\h:\\w\\$ '\n")
  process.env.HOME = home
  process.env.SHELL = '/bin/bash'
  delete process.env.ZDOTDIR
}
