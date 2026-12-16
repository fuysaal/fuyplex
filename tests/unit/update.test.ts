import { describe, expect, it } from 'vitest'
import {
  checkResult,
  compareVersions,
  feedUrl,
  sha256FromFile,
  sha512FromLatestYml,
  versionFromFileName
} from '../../src/shared/update'

describe('update helpers', () => {
  it('orders versions', () => {
    expect(compareVersions('0.2.0', '0.1.9')).toBe(1)
    expect(compareVersions('0.1.0', '0.1.0')).toBe(0)
    expect(compareVersions('1.0.0-beta.1', '1.0.0')).toBe(-1)
    expect(compareVersions('1.0.0', '1.0.0-rc')).toBe(1)
    expect(compareVersions('0.10.0', '0.9.0')).toBe(1)
    expect(() => compareVersions('x', '1.0.0')).toThrow('BAD_VERSION')
  })
  it('reads the version from installer names only', () => {
    expect(versionFromFileName('Fuyplex-1.2.3-setup.exe')).toBe('1.2.3')
    expect(versionFromFileName('FUYPLEX-1.2.3-beta.2-Setup.EXE')).toBe('1.2.3-beta.2')
    expect(versionFromFileName('Fuyplex 1.2.3.exe')).toBeNull()
    expect(versionFromFileName('evil-Fuyplex-1.2.3-setup.exe')).toBeNull()
    expect(versionFromFileName('Fuyplex-1.2.3-setup.exe.lnk')).toBeNull()
  })
  it('finds the sha512 for a file in latest.yml', () => {
    const sha = 'A'.repeat(86) + '=='
    const yml = `version: 0.2.0\nfiles:\n  - url: Fuyplex-0.2.0-setup.exe\n    sha512: ${sha}\n    size: 1\npath: Fuyplex-0.2.0-setup.exe\nsha512: ${sha}\n`
    expect(sha512FromLatestYml(yml, 'Fuyplex-0.2.0-setup.exe')).toBe(sha)
    expect(sha512FromLatestYml(yml, 'other.exe')).toBeNull()
  })
  it('reads .sha256 files', () => {
    const h = 'ab'.repeat(32)
    expect(sha256FromFile(`${h.toUpperCase()}  Fuyplex-0.2.0-setup.exe\n`)).toBe(h)
    expect(sha256FromFile('nope')).toBeNull()
  })
})

describe('update check feed', () => {
  const gh = { kind: 'github' as const, repo: 'fuyplex/fuyplex' }
  const js = { kind: 'json' as const, url: 'https://fuyplex.io/version.json' }

  it('a newer GitHub release, its page and notes', () => {
    const r = checkResult(
      gh,
      {
        tag_name: 'v0.7.0',
        html_url: 'https://github.com/fuyplex/fuyplex/releases/tag/v0.7.0',
        body: 'Fixes',
        published_at: '2027-01-02T00:00:00Z'
      },
      '0.6.0'
    )
    expect(r).toMatchObject({ state: 'newer', latest: '0.7.0', notes: 'Fixes' })
    expect(feedUrl(gh)).toBe('https://api.github.com/repos/fuyplex/fuyplex/releases/latest')
  })

  it('the same or an older version is current; drafts and pre-releases are not offered', () => {
    expect(
      checkResult(js, { version: '0.6.0', url: 'https://fuyplex.io/download' }, '0.6.0').state
    ).toBe('current')
    expect(checkResult(js, { version: '0.5.9' }, '0.6.0').state).toBe('current')
    expect(checkResult(gh, { tag_name: 'v9.0.0', prerelease: true }, '0.6.0').state).toBe('failed')
  })

  it('only https download pages are kept; junk is a failure, not a crash', () => {
    const r = checkResult(js, { version: '1.0.0', url: 'javascript:alert(1)' }, '0.6.0')
    expect(r).toMatchObject({ state: 'newer', url: null })
    expect(checkResult(js, 'not json', '0.6.0').state).toBe('failed')
    expect(checkResult(js, { version: '1.0' }, '0.6.0').state).toBe('failed')
  })
})
