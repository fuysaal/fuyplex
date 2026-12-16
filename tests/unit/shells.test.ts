import { defaultBindings } from '../../src/shared/actions'
import { SHELL_ACTIONS, chordForShell, shellForAction } from '../../src/shared/shells'
import type { ShellInfo } from '../../src/shared/types'

const sh = (id: ShellInfo['id']): ShellInfo => ({ id, value: id + '.exe', label: id })

test('each terminal type has a new-tab shortcut', () => {
  const b = defaultBindings()
  expect(b['ctrl+shift+p']).toBe('tab.newPowerShell')
  expect(b['ctrl+shift+m']).toBe('tab.newCmd')
  expect(b['ctrl+shift+g']).toBe('tab.newGitBash')
  expect(b['ctrl+shift+l']).toBe('tab.newWsl')
  expect(Object.keys(SHELL_ACTIONS)).toContain('tab.newWindowsPowerShell')
})

test('PowerShell prefers 7 and falls back to Windows PowerShell; missing shells give null', () => {
  expect(shellForAction('tab.newPowerShell', [sh('powershell'), sh('pwsh')])?.id).toBe('pwsh')
  expect(shellForAction('tab.newPowerShell', [sh('powershell')])?.id).toBe('powershell')
  expect(shellForAction('tab.newWsl', [sh('cmd')])).toBeNull()
  expect(shellForAction('tab.new', [sh('cmd')])).toBeNull()
})

test('menu shortcut follows the shell an action really opens', () => {
  const b = defaultBindings()
  expect(chordForShell('powershell', [sh('powershell')], b)).toBe('ctrl+shift+p')
  expect(chordForShell('powershell', [sh('powershell'), sh('pwsh')], b)).toBeNull()
  expect(chordForShell('pwsh', [sh('powershell'), sh('pwsh')], b)).toBe('ctrl+shift+p')
  expect(chordForShell('wsl', [sh('wsl')], b)).toBe('ctrl+shift+l')
})
