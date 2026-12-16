import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  canElevate,
  elevateScript,
  runPowerShell,
  winQuote
} from '../../src/main/sessions/elevated'
import { ADMIN_ACTIONS, shellForAdminAction } from '../../src/shared/shells'
import type { ShellInfo } from '../../src/shared/types'

const cmd: ShellInfo = {
  id: 'cmd',
  value: 'C:\\Windows\\System32\\cmd.exe',
  label: 'Command Prompt'
}

describe('canElevate', () => {
  it('allows plain shells on Windows only', () => {
    expect(canElevate(cmd, 'win32')).toBe(true)
    expect(canElevate({ ...cmd, args: ['--distribution', 'Ubuntu'] }, 'win32')).toBe(true)
    expect(canElevate(cmd, 'linux')).toBe(false)
  })
  it('refuses shells that need an environment or a start-up script', () => {
    expect(canElevate({ ...cmd, env: { MSYSTEM: 'UCRT64' } }, 'win32')).toBe(false)
    expect(canElevate({ ...cmd, prelude: 'Enter-VsDevShell' }, 'win32')).toBe(false)
  })
})

describe('winQuote', () => {
  it('leaves simple arguments alone', () => {
    expect(winQuote('/k')).toBe('/k')
  })
  it('quotes spaces, quotes and trailing backslashes', () => {
    expect(winQuote('C:\\Program Files\\x.bat')).toBe('"C:\\Program Files\\x.bat"')
    expect(winQuote('a "b"')).toBe('"a \\"b\\""')
    expect(winQuote('C:\\dir with space\\')).toBe('"C:\\dir with space\\\\"')
    expect(winQuote('')).toBe('""')
  })
})

describe('elevateScript', () => {
  it('asks for RunAs and keeps paths literal', () => {
    const s = elevateScript(
      { ...cmd, args: ['/k', "C:\\it's here\\VsDevCmd.bat"] },
      'C:\\Users\\me'
    )
    expect(s).toContain("$p.FileName = 'C:\\Windows\\System32\\cmd.exe'")
    expect(s).toContain("$p.Verb = 'runas'")
    expect(s).toContain(`$p.Arguments = '/k "C:\\it''s here\\VsDevCmd.bat"'`)
    expect(s).toContain("$p.WorkingDirectory = 'C:\\Users\\me'")
    expect(s).toContain('1223')
  })
  it('leaves out arguments and a relative folder', () => {
    const s = elevateScript(cmd, 'relative')
    expect(s).not.toContain('$p.Arguments')
    expect(s).not.toContain('$p.WorkingDirectory')
  })
})

describe('admin actions', () => {
  it('pick PowerShell 7 first, only shells that can elevate', () => {
    const shells: ShellInfo[] = [
      { id: 'powershell', value: 'powershell.exe', label: 'Windows PowerShell', elevate: true },
      { id: 'pwsh', value: 'pwsh.exe', label: 'PowerShell 7', elevate: true },
      { id: 'cmd', value: 'cmd.exe', label: 'Command Prompt', elevate: false }
    ]
    expect(Object.keys(ADMIN_ACTIONS)).toEqual(['tab.adminPowerShell', 'tab.adminCmd'])
    expect(shellForAdminAction('tab.adminPowerShell', shells)?.id).toBe('pwsh')
    expect(shellForAdminAction('tab.adminCmd', shells)).toBeNull()
  })
})

// The real script, with the RunAs verb taken out (UAC needs a person): the quoting
// reaches the program intact and the exit codes come back.
// Each case starts PowerShell (one or two seconds, more on a busy PC).
describe.runIf(process.platform === 'win32')(
  'elevateScript on Windows',
  { timeout: 30_000 },
  () => {
    it('starts the program with its arguments and folder', async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fx elev '))
      const out = path.join(dir, 'out.txt')
      const node = process.execPath
      const js = path.join(dir, "echo it's.js")
      fs.writeFileSync(
        js,
        `require('fs').writeFileSync(process.argv[2], JSON.stringify([process.argv.slice(3), process.cwd()]))`
      )
      const script = elevateScript(
        { value: node, args: [js, out, 'a b', 'say "hi"', 'end\\'] },
        dir,
        { elevate: false, wait: true }
      )
      expect(await runPowerShell(script)).toBe(0)
      const [args, cwd] = JSON.parse(fs.readFileSync(out, 'utf8')) as [string[], string]
      expect(args).toEqual(['a b', 'say "hi"', 'end\\'])
      expect(cwd.toLowerCase()).toBe(dir.toLowerCase())
      fs.rmSync(dir, { recursive: true, force: true })
    })
    it('returns 1 when the program does not exist', async () => {
      const script = elevateScript({ value: 'C:\\nope\\missing.exe' }, undefined, {
        elevate: false
      })
      expect(await runPowerShell(script)).toBe(1)
    })
    it('a No at the UAC prompt (ERROR_CANCELLED) exits 3, other errors 1', async () => {
      // Process.Start throws Win32Exception 1223 for a declined prompt; PowerShell wraps it.
      const base = elevateScript({ value: 'cmd.exe' }, undefined, { hidden: true })
      const start = /\$x = \[System\.Diagnostics\.Process\]::Start\(\$p\)/
      const raise = (code: number): string =>
        base.replace(
          start,
          `$x = ([Func[int]]{ throw (New-Object ComponentModel.Win32Exception ${code}) }).Invoke()`
        )
      expect(await runPowerShell(raise(1223))).toBe(3)
      expect(await runPowerShell(raise(2))).toBe(1)
    })
    it('the encoded command is valid PowerShell', () => {
      const encoded = Buffer.from(
        elevateScript(cmd).replace(/\$x = \[System\.Diagnostics\.Process\]::Start\(\$p\);/, ''),
        'utf16le'
      )
      expect(() =>
        execFileSync('powershell.exe', [
          '-NoProfile',
          '-EncodedCommand',
          encoded.toString('base64')
        ])
      ).not.toThrow()
    })
  }
)
