import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { freeName, missingTool, safeFileName } from '../../src/main/transfer'

describe('received file names', () => {
  test('only a plain name in the chosen folder', () => {
    expect(safeFileName('report.pdf')).toBe('report.pdf')
    expect(safeFileName('../../etc/passwd')).toBe('passwd')
    expect(safeFileName('C:\\Windows\\evil.dll')).toBe('evil.dll')
    expect(safeFileName('con .txt')).toBe('_con .txt')
    expect(safeFileName('a<b>:c?.txt')).toBe('abc.txt')
    expect(safeFileName('name. . ')).toBe('name')
    expect(safeFileName('..')).toBeNull()
    expect(safeFileName('x\u0007y')).toBe('xy')
    expect(safeFileName('CON.txt')).toBe('_CON.txt')
    expect(safeFileName('a'.repeat(300))).toBeNull()
  })
  test('an existing file is never overwritten', () => {
    const taken = new Set([path.join('d', 'r.txt'), path.join('d', 'r (2).txt')])
    expect(freeName('d', 'r.txt', (p) => taken.has(p))).toBe(path.join('d', 'r (3).txt'))
    expect(freeName('d', 'new', (p) => taken.has(p))).toBe(path.join('d', 'new'))
  })
})

describe('a server without the transfer tools', () => {
  test('is recognised in bash, sh, zsh and Ubuntu wording; other output is not', () => {
    expect(missingTool('-bash: rz: command not found\r\n')).toBe('lrzsz')
    expect(missingTool('sh: 1: sz: not found')).toBe('lrzsz')
    expect(missingTool('zsh: command not found: tsz')).toBe('trzsz')
    expect(missingTool("Command 'rz' not found, but can be installed with:")).toBe('lrzsz')
    expect(missingTool('bash: line 1: rz: command not found\n')).toBe('lrzsz')
    expect(missingTool('zsh: command not found: sz-foo')).toBeNull()
    expect(missingTool('log: user saw "rz: command not found" twice')).toBeNull()
    expect(missingTool('file.sz not found')).toBeNull()
    expect(missingTool('foo: command not found')).toBeNull()
  })
})
