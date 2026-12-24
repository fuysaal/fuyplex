import { expect, test, vi } from 'vitest'
import { terminalFolder as t } from '../../src/renderer/src/terminalFolder'

test('tells watchers the folder, once per change', () => {
  const w = { folder: vi.fn(), ran: vi.fn() }
  const off = t.watch('a', w)
  t.report('a', 'web1', '/srv')
  t.report('a', 'web1', '/srv')
  t.ran('a')
  t.ran('b')
  expect(w.folder.mock.calls).toEqual([['/srv']])
  expect(w.ran).toHaveBeenCalledTimes(1)
  off()
  t.report('a', 'web1', '/etc')
  expect(w.folder).toHaveBeenCalledTimes(1)
  expect(t.last('a')).toBe('/etc')
})

test('folders of another machine (a nested ssh) and Windows paths do not count', () => {
  t.report('c', '', '/home/me')
  t.report('c', 'web1', '/srv')
  t.report('c', 'db1', '/var/lib')
  t.report('c', 'web1', 'C:\\Users')
  expect(t.last('c')).toBe('/srv')
  t.forget('c')
  expect(t.last('c')).toBeNull()
})

test('a terminal that came from another window still knows its machine', () => {
  t.report('d', 'web1', '/srv')
  const told = t.told('d')!
  t.forget('d')
  t.report('d', told.host, told.path)
  t.report('d', 'db1', '/var/lib')
  expect(t.last('d')).toBe('/srv')
  expect(t.told('nobody')).toBeNull()
})
