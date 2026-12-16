import { describe, expect, it } from 'vitest'
import { listingMatch } from '../../src/shared/listing'

const name = (line: string): [string, string] | null => {
  const m = listingMatch(line)
  return m ? [line.slice(m.start, m.end), m.kind] : null
}

describe('listingMatch: ls -l (Linux, macOS, BusyBox)', () => {
  it('folders, links, programs; plain files stay plain', () => {
    expect(name('drwxr-xr-x  5 fuy fuy  4096 Dec  7 17:20 projects')).toEqual(['projects', 'dir'])
    expect(name('drwxr-xr-x. 2 root root    6 Apr 11  2023 my folder')).toEqual([
      'my folder',
      'dir'
    ])
    expect(name('lrwxrwxrwx  1 root root    7 Mar  1 09:00 bin -> usr/bin')).toEqual([
      'bin',
      'link'
    ])
    expect(name('-rwxr-xr-x  1 fuy fuy   220 Dec  7 17:20 build.sh')).toEqual(['build.sh', 'exec'])
    expect(name('-rwsr-xr-x  1 root root 55K Dec  7 17:20 sudo')).toEqual(['sudo', 'exec'])
    expect(name('drwxr-xr-x  2 fuy fuy 4.0K Dec  7 17:20 docs')).toEqual(['docs', 'dir'])
    expect(name('-rwsr-xr-x  1 root root 55680 Dec  7 17:20 sudo')).toEqual(['sudo', 'exec'])
    expect(name('-rw-r--r--  1 fuy fuy   807 Dec  7 17:20 .profile')).toBeNull()
    expect(name('srwxrwxrwx  1 root root    0 Dec  7 17:20 docker.sock')).toEqual([
      'docker.sock',
      'special'
    ])
    expect(name('crw-rw-rw-  1 root root 1, 3 Dec  7 17:20 null')).toEqual(['null', 'special'])
  })
  it('macOS extended attributes and other languages', () => {
    expect(name('drwx------@ 12 me  staff   384 Dec  7 17:20 Desktop')).toEqual(['Desktop', 'dir'])
    expect(name('drwxr-xr-x 2 fuy fuy 4096  7 Ara 17:20 belgeler')).toEqual(['belgeler', 'dir'])
    expect(name('drwxr-xr-x 2 fuy fuy 4096 Ara  7 17:20 belgeler')).toEqual(['belgeler', 'dir'])
  })
  it('ISO dates (--time-style=long-iso / full-iso)', () => {
    expect(name('drwxr-xr-x 2 fuy fuy 4096 2026-12-07 17:20 src')).toEqual(['src', 'dir'])
    expect(name('-rwxr-xr-x 1 fuy fuy 10 2026-12-07 17:20:01.123456789 +0300 run')).toEqual([
      'run',
      'exec'
    ])
  })
  it('ignores lines that only look similar', () => {
    expect(name('total 48')).toBeNull()
    expect(name('drwxr-xr-x is a permission string')).toBeNull()
    expect(name('')).toBeNull()
  })
})

describe('listingMatch: PowerShell', () => {
  it('folders, links and scripts', () => {
    expect(name('d----          12/7/2026   5:20 PM                projects')).toEqual([
      'projects',
      'dir'
    ])
    expect(name('d-r--          07.12.2026     17:20                Belgeler')).toEqual([
      'Belgeler',
      'dir'
    ])
    expect(name('-a---          12/7/2026   5:20 PM           1024 setup.exe')).toEqual([
      'setup.exe',
      'exec'
    ])
    expect(name('-a---          12/7/2026   5:20 PM            220 notes.txt')).toBeNull()
    expect(name('la---          12/7/2026   5:20 PM              0 link.txt -> C:\\x.txt')).toEqual(
      ['link.txt', 'link']
    )
  })
})

describe('listingMatch: cmd dir', () => {
  it('folders, junctions and programs', () => {
    expect(name('12/07/2026  05:20 PM    <DIR>          Program Files')).toEqual([
      'Program Files',
      'dir'
    ])
    expect(name('07.12.2026  17:20    <DIR>          .')).toEqual(['.', 'dir'])
    expect(
      name('07.12.2026  17:20    <JUNCTION>     Documents [C:\\Users\\me\\Documents]')
    ).toEqual(['Documents', 'link'])
    expect(name('12/07/2026  05:20 PM           123,456 tool.cmd')).toEqual(['tool.cmd', 'exec'])
    expect(name('07.12.2026  17:20             1.024 readme.md')).toBeNull()
  })
})
