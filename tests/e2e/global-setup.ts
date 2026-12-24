import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { writePlainBashHome } from '../helpers/home'
import { redirectTemp } from '../helpers/tempRoot'

/**
 * Linux / macOS: the app's terminals run the developer's own login shell and
 * dotfiles (custom prompts, oh-my-zsh), which tests cannot predict. Give every
 * run a fresh, empty home and plain bash. Windows tests set USERPROFILE per spec.
 */
export default function globalSetup(): () => void {
  const removeTemp = redirectTemp()
  if (process.platform === 'win32') return removeTemp
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-e2e-home-'))
  writePlainBashHome(home)
  // macOS bash 3.2 otherwise prints a "default shell is now zsh" notice in every terminal.
  process.env.BASH_SILENCE_DEPRECATION_WARNING = '1'
  process.env.HOME = home
  process.env.SHELL = '/bin/bash'
  delete process.env.ZDOTDIR
  return removeTemp
}
