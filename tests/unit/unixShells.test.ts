import { describe, expect, test } from 'vitest'
import {
  ZSH_NOCASE,
  defaultUnixShell,
  detectUnixShells,
  fishInit,
  parseEtcShells,
  zshFiles
} from '../../src/main/sessions/unixShells'

const fs =
  (...paths: string[]) =>
  (p: string) =>
    paths.includes(p)

describe('Linux / macOS shells', () => {
  test('/etc/shells: comments and blank lines are dropped', () => {
    expect(parseEtcShells('# comment\n/bin/sh\n\n/usr/bin/zsh\n  /usr/bin/fish \n')).toEqual([
      '/bin/sh',
      '/usr/bin/zsh',
      '/usr/bin/fish'
    ])
  })

  test('installed shells are found, the login shell comes first', () => {
    const list = detectUnixShells(
      { SHELL: '/usr/bin/zsh', PATH: '/usr/local/bin:/usr/bin' },
      fs('/usr/bin/bash', '/usr/bin/zsh', '/usr/bin/fish', '/bin/sh'),
      ['/usr/bin/zsh', '/bin/sh'],
      'linux'
    )
    expect(list.map((s) => s.id)).toEqual(['zsh', 'bash', 'fish', 'sh'])
    expect(list[0]).toMatchObject({ value: '/usr/bin/zsh', kind: 'zsh', group: 'Shells' })
    // Linux terminals start non-login shells.
    expect(list.every((s) => s.args === undefined)).toBe(true)
  })

  test('macOS starts bash, zsh and fish as login shells (as Terminal.app)', () => {
    const list = detectUnixShells(
      { SHELL: '/bin/zsh', PATH: '' },
      fs('/bin/zsh', '/bin/bash'),
      [],
      'darwin'
    )
    expect(list.find((s) => s.id === 'zsh')?.args).toEqual(['-l'])
    expect(list.find((s) => s.id === 'bash')?.args).toEqual(['-l'])
  })

  test('default shell: $SHELL, else bash, else sh', () => {
    expect(defaultUnixShell({ SHELL: '/usr/bin/fish' }, fs('/usr/bin/fish'))).toBe('/usr/bin/fish')
    expect(defaultUnixShell({ SHELL: '/gone/zsh' }, fs('/bin/bash'))).toBe('/bin/bash')
    expect(defaultUnixShell({}, fs())).toBe('/bin/sh')
  })

  test('zsh start-up files load the user files, add the reports and hand ZDOTDIR back', () => {
    const f = zshFiles(false)
    expect(Object.keys(f).sort()).toEqual(['.zprofile', '.zshenv', '.zshrc'])
    expect(f['.zshenv']).toContain('"$ZDOTDIR/.zshenv"')
    expect(f['.zshrc']).toContain('add-zsh-hook precmd __fuy_precmd')
    expect(f['.zshrc']).toContain('133;D')
    // The key of the terminal, not passed on to the programs it starts.
    expect(f['.zshrc']).toContain('133;P;fuyplex=')
    expect(f['.zshrc']).toContain('unset FUY_PROMPT_KEY; typeset +x __fuy_key')
    expect(f['.zshrc']).toContain('add-zle-hook-widget line-init __fuy_end')
    expect(f['.zshrc']).toContain('add-zle-hook-widget line-finish __fuy_run')
    expect(f['.zshrc'].trim().split('\n').slice(-2)[0]).toBe('ZDOTDIR="${FUY_USER_ZDOTDIR:-$HOME}"')
    expect(f['.zshrc']).not.toContain(ZSH_NOCASE)
    expect(zshFiles(true)['.zshrc']).toContain(ZSH_NOCASE)
  })

  test('fish reports the exit code after a command and the folder at the prompt', () => {
    expect(fishInit('')).toContain('--on-event fish_postexec')
    expect(fishInit('')).toContain('--on-event fish_prompt')
    expect(fishInit('')).not.toContain('133;P')
    expect(fishInit('aa11')).toContain('133;P;fuyplex=aa11')
    expect(fishInit('aa11')).toMatch(/function fish_prompt; __fuy_prompt; .*fuyplex=aa11;end/)
    expect(fishInit('aa11')).toMatch(/--on-event fish_preexec; .*fuyplex=aa11;run/)
    expect(fishInit('')).not.toContain('fish_preexec')
  })
})
