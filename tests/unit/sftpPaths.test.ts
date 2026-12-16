import {
  formatBytes,
  formatEta,
  joinPath,
  parentPath,
  sortEntries
} from '../../src/renderer/src/components/sftp/paths'
import type { FileEntry } from '../../src/shared/sftp'

test('remote paths are posix', () => {
  expect(joinPath('remote', '/home/a', 'b')).toBe('/home/a/b')
  expect(joinPath('remote', '/', 'etc')).toBe('/etc')
  expect(parentPath('remote', '/home/a')).toBe('/home')
  expect(parentPath('remote', '/home')).toBe('/')
  expect(parentPath('remote', '/')).toBeNull()
})

test('local paths are Windows paths; above a drive is the drive list', () => {
  expect(joinPath('local', 'C:\\Users', 'me')).toBe('C:\\Users\\me')
  expect(joinPath('local', 'C:\\', 'Users')).toBe('C:\\Users')
  expect(joinPath('local', '', 'D:\\')).toBe('D:\\')
  expect(parentPath('local', 'C:\\Users\\me')).toBe('C:\\Users')
  expect(parentPath('local', 'C:\\Users')).toBe('C:\\')
  expect(parentPath('local', 'C:\\')).toBe('')
  expect(parentPath('local', '')).toBeNull()
})

test('folders first, then names in natural order', () => {
  const e = (name: string, kind: 'file' | 'dir'): FileEntry => ({ name, kind, size: 0, mtime: 0 })
  expect(
    sortEntries([
      e('b10.txt', 'file'),
      e('zeta', 'dir'),
      e('b2.txt', 'file'),
      e('Alpha', 'dir')
    ]).map((x) => x.name)
  ).toEqual(['Alpha', 'zeta', 'b2.txt', 'b10.txt'])
})

test('sizes and time left read like Finder', () => {
  expect(formatBytes(0)).toBe('0 B')
  expect(formatBytes(1536)).toBe('1.5 KB')
  expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB')
  expect(formatEta(null)).toBe('')
  expect(formatEta(42)).toBe('42 s')
  expect(formatEta(125)).toBe('2 min 5 s')
  expect(formatEta(7300)).toBe('2 h 1 min')
})
