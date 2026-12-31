import { describe, expect, test, vi } from 'vitest'
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import {
  createPtySession,
  detectShells,
  endOnce,
  isImportableShell,
  isShellResolvable,
  remembered,
  RunningPtys,
  withAnswers,
  resolveShell,
  which
} from '../../src/main/sessions/pty'
import { programPath } from '../../src/main/programPath'
import type { ShellInfo } from '../../src/shared/types'
import { wslReady } from '../helpers/wsl'

test.runIf(process.platform === 'win32')(
  'powershell roundtrips unicode and exits on close',
  async () => {
    const s = createPtySession({
      shell: 'powershell.exe',
      cols: 80,
      rows: 24,
      startIn: process.cwd()
    })
    let out = ''
    const exited = new Promise<void>((r) => s.onExit(() => r()))
    s.onData((d) => (out += d))
    s.write('Write-Output "ğüşıöç İ"\r')
    const start = Date.now()
    while (!out.includes('ğüşıöç İ') && Date.now() - start < 10000) {
      await new Promise((r) => setTimeout(r, 100))
    }
    expect(out).toContain('ğüşıöç İ')
    s.close()
    await Promise.race([
      exited,
      new Promise((_, rej) => setTimeout(() => rej(new Error('no exit')), 10000))
    ])
  },
  30000
)

/** Output of a shell until `want` appears (or 15 s). */
async function until(s: ReturnType<typeof createPtySession>, want: RegExp): Promise<string> {
  let out = ''
  s.onData((d) => (out += d))
  const start = Date.now()
  while (!want.test(out) && Date.now() - start < 15000) {
    await new Promise((r) => setTimeout(r, 100))
  }
  return out
}

test.runIf(process.platform === 'win32')(
  'PowerShell and cmd start in the given folder and report it on every prompt',
  async () => {
    const win = process.env.SystemRoot ?? 'C:\\Windows'
    for (const shell of ['powershell.exe', 'cmd.exe']) {
      const s = createPtySession({ shell, cols: 120, rows: 30, startIn: win, key: 'aa11' })
      try {
        const report = new RegExp(
          `\\x1b\\]9;9;"?${win.replace(/\\/g, '\\\\')}"?\\x1b\\\\[\\s\\S]*\\x1b\\]133;P;fuyplex=aa11${shell === 'cmd.exe' ? ';echo' : '\\x07[\\s\\S]*> ?\\x1b\\]133;P;fuyplex=aa11;end'}(?:\\x1b\\\\|\\x07)`,
          'i'
        )
        expect(await until(s, report)).toMatch(report)
      } finally {
        s.close()
      }
    }
  },
  45000
)

test.runIf(process.platform === 'win32')(
  "Fuyplex's prompt: PowerShell and cmd draw the chosen style",
  async () => {
    const { parseTemplate } = await import('../../src/shared/prompt')
    const win = process.env.SystemRoot ?? 'C:\\Windows'
    const prompt = {
      parts: parseTemplate('{user}@{host} {dir} % '),
      colors: false,
      fixed: { user: 'tester', host: 'box' }
    }
    const want: Record<string, RegExp> = {
      // ConPTY may draw the trailing space as a cursor move.
      'powershell.exe': /tester@box Windows %/i,
      'cmd.exe': /tester@box C:\\Windows %/i
    }
    // ConPTY draws spaces as cursor moves at times; read the screen text instead.

    const screen = (o: string): string =>
      o.replace(new RegExp(`${String.fromCharCode(27)}\\[(\\d*)C`, 'g'), (_, n) =>
        ' '.repeat(Number(n || 1))
      )
    for (const [shell, re] of Object.entries(want)) {
      const s = createPtySession({ shell, cols: 120, rows: 30, startIn: win, prompt })
      try {
        let out = ''
        s.onData((d) => (out += d))
        const start = Date.now()
        while (!re.test(screen(out)) && Date.now() - start < 15000) {
          await new Promise((r) => setTimeout(r, 100))
        }
        expect(screen(out)).toMatch(re)
      } finally {
        s.close()
      }
    }
  },
  45000
)

test.runIf(wslReady())(
  "Fuyplex's prompt in WSL: PS1 wins over ~/.bashrc",
  async () => {
    const { parseTemplate } = await import('../../src/shared/prompt')
    const prompt = {
      parts: parseTemplate('[fuyplex {dir}]$ '),
      colors: false,
      fixed: { user: 'x', host: 'y' }
    }
    const s = createPtySession({ shell: 'wsl.exe', cols: 120, rows: 30, prompt })
    try {
      s.write('cd /var/log\r')
      expect(await until(s, /\[fuyplex log\]\$/)).toMatch(/\[fuyplex log\]\$/)
    } finally {
      s.close()
    }
  },
  45000
)

test.runIf(process.platform === 'win32')(
  'write after exit does not throw',
  async () => {
    const s = createPtySession({
      shell: 'powershell.exe',
      cols: 80,
      rows: 24,
      startIn: process.cwd()
    })
    const exited = new Promise<void>((r) => s.onExit(() => r()))
    s.close()
    await exited
    expect(() => s.write('x')).not.toThrow()
    expect(() => s.resize(10, 10)).not.toThrow()
  },
  30000
)

describe.runIf(process.platform === 'win32')('which / resolveShell with PATHEXT', () => {
  const present = new Set(['c:\\bin\\cmd.exe', 'c:\\bin\\tool.bat'])
  const env = { PATH: 'C:\\x;C:\\bin', PATHEXT: '.COM;.EXE;.BAT;.CMD' }
  const exists = (p: string): boolean => present.has(p.toLowerCase())
  const w = (n: string): boolean => which(n, env, exists)

  test('extensionless names resolve through PATHEXT', () => {
    expect(w('cmd')).toBe(true)
    expect(w('tool')).toBe(true)
    expect(w('cmd.exe')).toBe(true)
    expect(w('nosuch')).toBe(false)
  })
  test('default PATHEXT when unset', () => {
    expect(which('cmd', { PATH: 'C:\\bin' }, exists)).toBe(true)
  })
  test('resolveShell reports whether preferred was honoured', () => {
    expect(resolveShell('cmd', w)).toBe('cmd')
    expect(resolveShell('typo', w)).toBe('powershell.exe')
    expect(isShellResolvable('cmd', w)).toBe(true)
    expect(isShellResolvable('typo', w)).toBe(false)
  })

  test('one shell scan probes each path once across both passes and refreshes on demand', async () => {
    const { scanWindowsShells } = await import('../../src/main/sessions/pty')
    const seen = vi.fn((file: string) => file.endsWith('wsl.exe'))
    const env = { PATH: 'C:\\Windows\\System32;C:\\bin;C:\\bin', SystemRoot: 'C:\\Windows' }
    const run = vi.fn(async () => 'Ubuntu\nDebian\n')
    const list = await scanWindowsShells(env, seen, run)
    expect(list.map((s) => s.id)).toEqual(['wsl', 'wsl:Debian'])
    expect(run).toHaveBeenCalledTimes(1)
    expect(new Set(seen.mock.calls.map(([file]) => file)).size).toBe(seen.mock.calls.length)
    seen.mockImplementation((file) => file.endsWith('cmd.exe'))
    expect((await scanWindowsShells(env, seen, run)).map((s) => s.id)).toEqual(['cmd'])
  })

  test('relative program paths cannot escape the PATH search', () => {
    expect(isShellResolvable('../bin/fake', () => true)).toBe(false)
    expect(isShellResolvable('.\\fake.exe', () => true)).toBe(false)
    expect(isShellResolvable('C:fake.exe', () => true)).toBe(false)
  })

  test('detects supported shells on PATH and common Windows install paths', () => {
    const paths = new Set([
      'c:\\windows\\system32\\cmd.exe',
      'c:\\program files\\git\\bin\\bash.exe'
    ])
    const existsPath = (p: string): boolean => paths.has(p.toLowerCase())
    const shells = detectShells(
      (exe) => exe === 'pwsh.exe',
      { SystemRoot: 'C:\\Windows', ProgramFiles: 'C:\\Program Files' },
      existsPath
    )
    expect(shells).toEqual([
      { id: 'pwsh', value: 'pwsh.exe', label: 'PowerShell 7', group: 'Windows' },
      {
        id: 'cmd',
        value: 'C:\\Windows\\System32\\cmd.exe',
        label: 'Command Prompt',
        group: 'Windows'
      },
      {
        id: 'gitbash',
        value: 'C:\\Program Files\\Git\\bin\\bash.exe',
        label: 'Git Bash',
        group: 'Unix tools'
      }
    ])
  })

  test('Git Bash install wins over a bash.exe on PATH (System32 bash is WSL)', () => {
    const shells = detectShells(
      (exe) => exe === 'bash.exe',
      { SystemRoot: 'C:\\Windows', ProgramFiles: 'C:\\Program Files' },
      (p) => p.toLowerCase() === 'c:\\program files\\git\\bin\\bash.exe'
    )
    expect(shells).toEqual([
      {
        id: 'gitbash',
        value: 'C:\\Program Files\\Git\\bin\\bash.exe',
        label: 'Git Bash',
        group: 'Unix tools'
      }
    ])
  })

  test('one entry per WSL distribution, VS developer shells, MSYS2 and Cygwin', () => {
    const files = new Set(
      [
        'C:\\Windows\\System32\\wsl.exe',
        'C:\\Windows\\System32\\cmd.exe',
        'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
        'C:\\Program Files (x86)\\Microsoft Visual Studio\\Installer\\vswhere.exe',
        'C:\\VS\\Common7\\Tools\\VsDevCmd.bat',
        'C:\\VS\\Common7\\Tools\\Microsoft.VisualStudio.DevShell.dll',
        'C:\\msys64\\usr\\bin\\bash.exe'
      ].map((x) => x.toLowerCase())
    )
    const run = (exe: string): string | null =>
      exe.endsWith('wsl.exe')
        ? Buffer.from('Ubuntu-24.04\r\ndocker-desktop\r\nDebian\r\n', 'utf16le').toString('utf16le')
        : exe.endsWith('vswhere.exe')
          ? JSON.stringify([
              {
                installationPath: 'C:\\VS',
                productId: 'Microsoft.VisualStudio.Product.Community',
                catalog: { productLineVersion: '2022' }
              }
            ])
          : null
    const shells = detectShells(
      () => false,
      { SystemRoot: 'C:\\Windows', ProgramFiles: 'C:\\Program Files', SystemDrive: 'C:' },
      (p) => files.has(p.toLowerCase()),
      run
    )
    const by = (id: string): (typeof shells)[number] | undefined => shells.find((x) => x.id === id)
    expect(shells.map((x) => x.id)).toEqual([
      'powershell',
      'cmd',
      'wsl',
      'wsl:Debian',
      'vsdevps:0',
      'vsdevcmd:0',
      'msys2'
    ])
    expect(by('wsl')).toMatchObject({
      label: 'Ubuntu-24.04',
      args: ['--distribution', 'Ubuntu-24.04']
    })
    expect(by('vsdevcmd:0')).toMatchObject({
      label: 'Developer Command Prompt (VS 2022 Community)',
      kind: 'cmd',
      args: ['/k', 'C:\\VS\\Common7\\Tools\\VsDevCmd.bat']
    })
    expect(by('vsdevps:0')?.prelude).toContain("Enter-VsDevShell -VsInstallPath 'C:\\VS'")
    expect(by('msys2')).toMatchObject({ env: { MSYSTEM: 'UCRT64', CHERE_INVOKING: '1' } })
  })

  test('wsl output is UTF-16; Docker Desktop distributions are skipped', async () => {
    const { decodeOutput, wslDistros } = await import('../../src/main/sessions/pty')
    const raw = Buffer.from('Ubuntu\r\ndocker-desktop-data\r\n', 'utf16le')
    const text = decodeOutput(raw)
    expect(wslDistros(() => text, 'wsl.exe')).toEqual(['Ubuntu'])
    expect(wslDistros(() => null, 'wsl.exe')).toEqual([])
  })

  test("a Developer PowerShell runs its prelude before Fuyplex's prompt", async () => {
    const { shellIntegration } = await import('../../src/main/sessions/pty')
    const r = shellIntegration('powershell.exe', {}, null, {
      kind: 'powershell',
      prelude: 'Enter-X'
    })
    expect(r.args[2].startsWith('Enter-X; ')).toBe(true)
    expect(
      shellIntegration('C:\\msys64\\usr\\bin\\bash.exe', {}, null, { kind: 'bash' }).env
    ).toHaveProperty('PROMPT_COMMAND')
  })
})

const decode = (args: string[]): string => {
  // Readable, never encoded: security software distrusts an encoded command.
  expect(args.slice(0, 2)).toEqual(['-NoExit', '-Command'])
  expect(args).toHaveLength(3)
  return args[2]
}

describe('shellIntegration', () => {
  test('pwsh shows directories as blue text (macOS ls) and reports its folder', async () => {
    const { shellIntegration } = await import('../../src/main/sessions/pty')
    for (const sh of ['pwsh.exe', 'C:\\Program Files\\PowerShell\\7\\PWSH.EXE']) {
      const script = decode(shellIntegration(sh).args)
      // Only the stock value is replaced, so a profile customisation wins.
      expect(script).toContain('$PSStyle.FileInfo.Directory -eq "`e[44;1m"')
      expect(script).toContain('$PSStyle.FileInfo.Directory = "`e[1;34m"')
      expect(script).toContain("']9;9;")
    }
  })
  test('pwsh leaves file colours to Fuyplex when its own list colours are on', async () => {
    const { shellIntegration } = await import('../../src/main/sessions/pty')
    const script = decode(shellIntegration('pwsh.exe', {}, null, { fileColours: true }).args)
    // Stock values only: colours from the user's profile stay.
    expect(script).toContain('if ($f.Directory -eq "`e[44;1m") { $f.Directory = "" }')
    expect(script).toContain('if ($f.Executable -eq "`e[32;1m") { $f.Executable = "" }')
    expect(script).not.toContain('"`e[1;34m"')
  })
  test('Windows PowerShell wraps the prompt to report its folder', async () => {
    const { shellIntegration } = await import('../../src/main/sessions/pty')
    const script = decode(shellIntegration('powershell.exe').args)
    expect(script).toContain('& $global:__fuyplexPrompt')
    expect(script).toContain("else { 'PS '")
    expect(script).not.toContain('PSStyle')
  })
  test('cmd keeps the user prompt after the folder report', async () => {
    const { shellIntegration } = await import('../../src/main/sessions/pty')
    expect(shellIntegration('cmd.exe', {}).env.PROMPT).toBe('$e]9;9;$p$e\\$p$g')
    expect(shellIntegration('cmd.exe', { PROMPT: '$t $p$g' }).env.PROMPT).toBe(
      '$e]9;9;$p$e\\$t $p$g'
    )
  })
  test('Git Bash and WSL report $PWD with OSC 7; WSLENV carries it into Linux', async () => {
    const { shellIntegration } = await import('../../src/main/sessions/pty')
    const git = shellIntegration('C:\\Program Files\\Git\\bin\\bash.exe', {})
    expect(git.args).toEqual(['--login', '-i'])
    expect(git.env.PROMPT_COMMAND).toContain(']7;file://')
    const wsl = shellIntegration('C:\\Windows\\System32\\wsl.exe', { WSLENV: 'FOO/u' })
    expect(wsl.args).toEqual([])
    expect(wsl.env.WSLENV).toBe('FOO/u:PROMPT_COMMAND')
    expect(shellIntegration('wsl.exe', {}).env.WSLENV).toBe('PROMPT_COMMAND')
  })
  test('every reporting shell shows the key of its terminal after the folder', async () => {
    const { shellIntegration } = await import('../../src/main/sessions/pty')
    const of = (shell: string, kind?: 'bash' | 'fish'): string => {
      const r = shellIntegration(shell, {}, null, { kind, key: 'aa11' })
      return [...r.args, r.env.PROMPT ?? '', r.env.PROMPT_COMMAND ?? ''].join(' ')
    }
    for (const text of [
      of('pwsh.exe'),
      of('powershell.exe'),
      of('cmd.exe'),
      of('/usr/bin/fish', 'fish')
    ]) {
      expect(text).toContain(']133;P;fuyplex=aa11')
      expect(text.indexOf('fuyplex=aa11')).toBeGreaterThan(text.search(/\]9;9;|\]7;/))
    }
    // bash passes PROMPT_COMMAND on to every program: the key comes apart and stays in bash.
    for (const [shell, kind] of [
      ['C:\\Program Files\\Git\\bin\\bash.exe', undefined],
      ['wsl.exe', undefined],
      ['/bin/bash', 'bash']
    ] as const) {
      const { env } = shellIntegration(shell, {}, null, { kind, key: 'aa11' })
      expect(env.FUY_PROMPT_KEY).toBe('aa11')
      expect(env.PROMPT_COMMAND).not.toContain('aa11')
      expect(env.PROMPT_COMMAND).toMatch(/\]7;.*export -n FUY_PROMPT_KEY.*\]133;P;fuyplex=%s/)
      expect(env.PROMPT_COMMAND).toMatch(/fuyplex=%s;end.*export -n __fuy_end.*PS1=/)
      // Its own line runs, also one accepted by a key not known here; a prompt program may
      // write PS1 again, so the marks are added once more last.
      expect(env.PROMPT_COMMAND).toMatch(/fuyplex=%s;run.*export -n __fuy_end __fuy_run;.*PS0=/)
      expect(env.PROMPT_COMMAND).toMatch(/__fuy_tail=1.*PROMPT_COMMAND\+=\("\$__fuy_t"\)/)
      // ... but not where nothing follows, or where a DEBUG trap would see that step.
      expect(env.PROMPT_COMMAND.endsWith('__fuy_ps; }')).toBe(true)
      expect(env.PROMPT_COMMAND).toMatch(
        /!= \*"__fuy_ps; }" \]\].*-lt 44 .*trap -p DEBUG.*then :; elif/
      )
      // An error under `set -u`.
      expect(env.PROMPT_COMMAND).not.toContain('#PROMPT_COMMAND[@]')
      if (shell === 'wsl.exe') expect(env.WSLENV).toBe('PROMPT_COMMAND:FUY_PROMPT_KEY')
    }
    // The start-up files of zsh are shared by its terminals: the key comes apart.
    expect(shellIntegration('/bin/zsh', {}, null, { kind: 'zsh', key: 'aa11' }).env).toMatchObject({
      FUY_PROMPT_KEY: 'aa11'
    })
  })
  test('System32 bash.exe and unknown shells get nothing', async () => {
    const { shellIntegration } = await import('../../src/main/sessions/pty')
    expect(shellIntegration('bash.exe', {})).toEqual({ args: [], env: {} })
    expect(shellIntegration('nu.exe', {})).toEqual({ args: [], env: {} })
  })
})

describe.runIf(process.platform === 'win32')('startDir', () => {
  const yes = (): boolean => true
  test('Windows shells start in a reported drive folder that exists', async () => {
    const { startDir } = await import('../../src/main/sessions/pty')
    expect(startDir('pwsh.exe', 'C:\\Windows', yes)).toEqual({ cwd: 'C:\\Windows', args: [] })
    expect(startDir('cmd.exe', 'C:\\gone', () => false)).toEqual({ args: [] })
    // Git Bash and prompt themes report posix-style drive paths.
    const git = 'C:\\Program Files\\Git\\bin\\bash.exe'
    expect(startDir(git, '/c/Users/me', yes)).toEqual({ cwd: 'C:\\Users\\me', args: [] })
    expect(startDir(git, '/d', yes)).toEqual({ cwd: 'D:\\', args: [] })
    expect(startDir('pwsh.exe', '/C:/Users/me', yes)).toEqual({ cwd: 'C:\\Users\\me', args: [] })
    // Not on a drive (msys /usr, UNC): home.
    expect(startDir(git, '/usr/bin', yes)).toEqual({ args: [] })
    expect(startDir('cmd.exe', '\\\\server\\share', yes)).toEqual({ args: [] })
    expect(startDir('cmd.exe', undefined, yes)).toEqual({ args: [] })
    expect(startDir('cmd.exe', 'C:\\a\nb', yes)).toEqual({ args: [] })
  })
  test('WSL gets the Linux folder through --cd', async () => {
    const { startDir } = await import('../../src/main/sessions/pty')
    expect(startDir('wsl.exe', '/var/log', () => false)).toEqual({ args: ['--cd', '/var/log'] })
    expect(startDir('wsl.exe', 'C:\\x', yes)).toEqual({ args: [] })
    expect(startDir('wsl.exe', '/tmp/a" --x', yes)).toEqual({ args: [] })
  })
})

describe('bash integration', () => {
  const bash = process.platform === 'win32' ? 'C:\\Program Files\\Git\\bin\\bash.exe' : '/bin/bash'
  // PROMPT_COMMAND arrays require Bash 5.1. macOS still ships Bash 3.2.
  const modern =
    existsSync(bash) &&
    spawnSync(bash, [
      '--noprofile',
      '--norc',
      '-c',
      '(( BASH_VERSINFO[0] * 100 + BASH_VERSINFO[1] >= 501 ))'
    ]).status === 0
  test.skipIf(!modern).each(['array', 'string'])(
    'a wrapped Bash prompt with a DEBUG timer (%s) removes the extra prompt step',
    async (form) => {
      const { shellIntegration } = await import('../../src/main/sessions/pty')
      const { env } = shellIntegration(bash, {}, null, { kind: 'bash', key: 'aa11' })
      // A wrapper hides DEBUG from the hook. The timer ignores the wrapper itself.
      const setup = [
        'hook=$PROMPT_COMMAND',
        'wrapped() { eval "$hook"; PS1="ready>"; }',
        'unset __fuy_tail',
        form === 'array' ? 'PROMPT_COMMAND=(wrapped :)' : 'PROMPT_COMMAND=wrapped',
        'trap \'case $BASH_COMMAND in wrapped|:) ;; *) echo TIMER:"$BASH_COMMAND";; esac\' DEBUG'
      ].join('\n')
      const result = spawnSync(bash, ['--noprofile', '--norc', '-i'], {
        env: { ...process.env, ...env, HISTFILE: '/dev/null', TERM: 'dumb' },
        encoding: 'utf8',
        input: setup + '\ntrue\nfalse\nexit 0\n'
      })
      expect(result.status).toBe(0)
      // Only the first probe can be visible to DEBUG. Later prompts have no extra commands.
      expect(result.stdout.match(/TIMER:.*$/gm)?.slice(-3)).toEqual([
        'TIMER:true',
        'TIMER:false',
        'TIMER:exit 0'
      ])
    }
  )
  test('the exit code is saved before PS1 is set, so it is not reset to 0', async () => {
    const { shellIntegration } = await import('../../src/main/sessions/pty')
    const prompt = { parts: [], colors: false, fixed: { user: 'u', host: 'h' } } as never
    const pc = shellIntegration('C:\\Program Files\\Git\\bin\\bash.exe', {}, prompt).env
      .PROMPT_COMMAND
    expect(pc.startsWith('__fuy_rc=$?; ')).toBe(true)
    expect(pc).toContain('"$__fuy_rc"')
    expect(pc.indexOf('PS1=')).toBeGreaterThan(pc.indexOf('__fuy_rc=$?'))
  })
  test('case-insensitive Tab and cd only when asked', async () => {
    const { shellIntegration, BASH_NOCASE } = await import('../../src/main/sessions/pty')
    const git = 'C:\\Program Files\\Git\\bin\\bash.exe'
    expect(shellIntegration(git, {}).env.PROMPT_COMMAND).not.toContain('completion-ignore-case')
    const on = shellIntegration(git, {}, null, { noCase: true }).env.PROMPT_COMMAND
    expect(on).toContain(BASH_NOCASE)
    expect(on).toContain('bind "set completion-ignore-case on"')
    const wsl = shellIntegration('C:\\Windows\\System32\\wsl.exe', {}, null, { noCase: true }).env
    expect(wsl.PROMPT_COMMAND).toContain(BASH_NOCASE)
    // Windows shells are case-insensitive already; nothing is added.
    expect(
      shellIntegration('cmd.exe', {}, null, { noCase: true }).env.PROMPT_COMMAND
    ).toBeUndefined()
  })
})

describe('programPath', () => {
  const env = { PATH: 'C:\\Tools;.;"C:\\Program Files\\X"', SystemRoot: 'C:\\Windows' }
  const on =
    (...files: string[]) =>
    (p: string) =>
      files.includes(p)
  it('gives node-pty a full path, so the working folder is never looked at', () => {
    expect(programPath('wsl.exe', env, on('C:\\Windows\\System32\\wsl.exe'), true)).toBe(
      'C:\\Windows\\System32\\wsl.exe'
    )
    expect(programPath('pwsh', env, on('C:\\Program Files\\X\\pwsh.exe'), true)).toBe(
      'C:\\Program Files\\X\\pwsh.exe'
    )
  })
  it('prefers System32, as Windows does, over another copy on PATH', () => {
    expect(
      programPath(
        'bash.exe',
        env,
        on('C:\\Tools\\bash.exe', 'C:\\Windows\\System32\\bash.exe'),
        true
      )
    ).toBe('C:\\Windows\\System32\\bash.exe')
  })
  it('leaves full paths, unknown names and other systems alone', () => {
    expect(programPath('D:\\a\\b.exe', env, on(), true)).toBe('D:\\a\\b.exe')
    expect(programPath('nope.exe', env, on('.\\nope.exe', 'nope.exe'), true)).toBe('nope.exe')
    expect(programPath('bash', env, on(), false)).toBe('bash')
  })
})

describe('looking for shells without holding up the app', () => {
  test('helpers run side by side and their answers reach the second pass', async () => {
    const asked: string[] = []
    let release = (): void => {}
    const gate = new Promise<void>((r) => (release = r))
    const result = withAnswers(
      (run) => [run('a.exe', ['1']), run('b.exe', [])],
      async (exe) => {
        asked.push(exe)
        await gate
        return exe === 'a.exe' ? 'A' : null
      }
    )
    expect(asked).toEqual(['a.exe', 'b.exe'])
    release()
    expect(await result).toEqual(['A', null])
    expect(asked).toHaveLength(2)
  })

  test('nothing to ask: one pass is enough', async () => {
    const find = vi.fn(() => 'x')
    expect(await withAnswers(find, async () => null)).toBe('x')
    expect(find).toHaveBeenCalledTimes(1)
  })

  test('callers share one search; an old list is given at once and renewed behind it', async () => {
    let n = 0
    let t = 0
    const make = vi.fn(async () => ++n)
    const list = remembered(make, 100, () => t)
    expect(await Promise.all([list(), list()])).toEqual([1, 1])
    expect(make).toHaveBeenCalledTimes(1)
    t = 100
    expect(await list()).toBe(1)
    expect(make).toHaveBeenCalledTimes(2)
    await Promise.resolve()
    expect(await list()).toBe(2)
    expect(await list(true)).toBe(3)
    expect(make).toHaveBeenCalledTimes(3)
  })

  test('a failed search is not remembered', async () => {
    const make = vi.fn().mockRejectedValueOnce(new Error('no')).mockResolvedValue('ok')
    const list = remembered(make, 100, () => 0)
    await expect(list()).rejects.toThrow('no')
    expect(await list()).toBe('ok')
  })
})

describe('a shell named by an imported file', () => {
  const shells = [{ id: 'pwsh', value: 'C:\\PS\\pwsh.exe', label: 'PowerShell' }] as ShellInfo[]
  test('one found here or already chosen is taken', () => {
    expect(isImportableShell('pwsh', null, shells)).toBe(true)
    expect(isImportableShell('C:\\PS\\pwsh.exe', null, shells)).toBe(true)
    expect(isImportableShell('D:\\my\\sh.exe', 'D:\\my\\sh.exe', shells)).toBe(true)
  })
  test('any other program is not, even one that exists', () => {
    expect(isImportableShell(process.execPath, null, shells)).toBe(false)
    expect(isImportableShell('\\\\evil\\s\\x.exe', 'pwsh', shells)).toBe(false)
  })
})

describe('endOnce', () => {
  test('a console is freed once, and never resized after that', () => {
    const kill = vi.fn()
    const resize = vi.fn()
    const pty = endOnce({ kill, resize })
    pty.resize(90, 30)
    pty.kill()
    pty.kill()
    pty.resize(100, 40)
    expect(kill).toHaveBeenCalledTimes(1)
    expect(resize.mock.calls).toEqual([[90, 30]])
  })

  // Without the guard this ends the whole test process (heap corruption, 0xc0000374).
  test.runIf(process.platform === 'win32')(
    'a real PowerShell survives being closed twice in a row',
    async () => {
      const s = createPtySession({ shell: 'powershell.exe', cols: 80, rows: 24 })
      const exited = new Promise<void>((r) => s.onExit(() => r()))
      await new Promise<void>((r) => s.onData(() => r()))
      await new Promise((r) => setTimeout(r, 1000))
      s.close()
      s.close()
      s.resize(100, 40)
      await exited
    },
    30000
  )
})

describe('RunningPtys', () => {
  const fake = (): { onExit: (f: () => void) => { dispose(): void }; exit: () => void } => {
    let tell = (): void => {}
    return {
      onExit: (f) => {
        tell = f
        return { dispose: () => {} }
      },
      exit: () => tell()
    }
  }

  test('waits for the last program, not the first', async () => {
    const r = new RunningPtys()
    const [a, b] = [fake(), fake()]
    r.add(a as never)
    r.add(b as never)
    let done = false
    const ended = r.ended(60000).then(() => (done = true))
    a.exit()
    await new Promise((f) => setTimeout(f, 20))
    expect([done, r.count]).toEqual([false, 1])
    b.exit()
    await ended
    expect(r.count).toBe(0)
  })

  test('nothing running: no wait; a program that never ends: only up to the limit', async () => {
    const r = new RunningPtys()
    await r.ended(60000)
    r.add(fake() as never)
    await r.ended(20)
    expect(r.count).toBe(1)
  })
})
