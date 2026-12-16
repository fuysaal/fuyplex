import { expect, test } from 'vitest'
import { isAbsoluteWinPath } from '../../src/shared/keyPath'

test('accepts drive and UNC paths', () => {
  expect(isAbsoluteWinPath('C:\\Users\\a\\.ssh\\id_rsa')).toBe(true)
  expect(isAbsoluteWinPath('c:/Users/a/id')).toBe(true)
  expect(isAbsoluteWinPath('\\\\server\\share\\key')).toBe(true)
})

test('rejects relative, drive-relative and rooted-without-drive paths', () => {
  for (const p of ['\\foo', '/foo', 'C:foo', 'C:', 'id_rsa', '.\\id', '\\\\server', '\\\\', '']) {
    expect(isAbsoluteWinPath(p), p).toBe(false)
  }
})
