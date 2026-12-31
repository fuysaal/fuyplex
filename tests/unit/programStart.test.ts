import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { findTools } from '../../src/main/containers'
import { findCloudCli } from '../../src/main/backup/cloud'
import { commandStream } from '../../src/main/sessions/proxy'
import { pathDirs, programPath, systemTool } from '../../src/main/programPath'

/**
 * Windows looks for a bare program name in the working folder before PATH: a cmdkey.exe
 * planted in the folder Fuyplex was opened from would run instead of the system's.
 */
const MAIN = path.join(__dirname, '../../src/main')

function sources(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name)
    return e.isDirectory() ? sources(p) : /\.ts$/.test(e.name) ? [p] : []
  })
}

test('no program is started by a bare name', () => {
  const bare =
    /\b(?:execFile|execFileSync|spawn|spawnSync|exec|execSync|run)\(\s*['"`]([\w.-]+)['"`]/g
  const found = sources(MAIN).flatMap((f) =>
    [...fs.readFileSync(f, 'utf8').matchAll(bare)].map((m) => `${path.relative(MAIN, f)}: ${m[1]}`)
  )
  expect(found).toEqual([])
})

describe('finding programs', () => {
  test('system tools have a full path', () => {
    expect(systemTool('reg.exe', { SystemRoot: 'D:\\Win' })).toBe('D:\\Win\\System32\\reg.exe')
    expect(systemTool('reg.exe', {})).toBe('C:\\Windows\\System32\\reg.exe')
    expect(systemTool('powershell.exe', {})).toBe(
      'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'
    )
  })

  test('relative folders on PATH are left out', () => {
    expect(pathDirs({ PATH: '.;C:\\a;;bin;"C:\\b c"; C:\\d ' }, true)).toEqual([
      'C:\\a',
      'C:\\b c',
      'C:\\d'
    ])
    expect(pathDirs({ PATH: '.:/usr/bin::bin' }, false)).toEqual(['/usr/bin'])
  })

  test('a tool in the working folder is not taken through a "." on PATH', () => {
    const only = (p: string): boolean => /^(docker|aws)(\.exe)?$/.test(p)
    const env = { PATH: '.', ProgramFiles: 'C:\\pf' }
    expect(findTools(env, only).docker).toBeNull()
    expect(findCloudCli('aws', env, only)).toBeNull()
  })

  test('automatic PATH lookup skips shares, relative paths and duplicate entries', () => {
    const env = { PATH: 'C:\\bin;\\\\server\\share;.;"C:\\bin";D:\\tools;D:\\tools' }
    expect(pathDirs(env, true)).toEqual(['C:\\bin', 'D:\\tools'])
    expect(pathDirs({ PATH: '/bin:../bin:/bin:/usr/bin' }, false)).toEqual(['/bin', '/usr/bin'])
  })

  test('a name found nowhere stays bare', () => {
    expect(programPath('x.exe', { PATH: '.' }, (p) => p === 'x.exe', true)).toBe('x.exe')
  })

  test.runIf(process.platform === 'win32')('a proxy command that is not installed fails', () => {
    expect(() => commandStream('fuyplex-no-such-tool %h', 'h', 22)).toThrow('not found')
  })
})
