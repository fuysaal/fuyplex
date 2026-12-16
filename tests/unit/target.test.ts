import { describe, it, expect } from 'vitest'
import { parseTarget } from '../../src/shared/target'

describe('parseTarget', () => {
  it('user@host:port', () => {
    expect(parseTarget('root@10.0.0.5:2222', 'me')).toEqual({
      username: 'root',
      host: '10.0.0.5',
      port: 2222
    })
  })
  it('bare host uses defaults', () => {
    expect(parseTarget('example.com', 'me')).toEqual({
      username: 'me',
      host: 'example.com',
      port: 22
    })
  })
  it('trims input and keeps case', () => {
    expect(parseTarget('  Foo.COM ', 'me')).toEqual({ username: 'me', host: 'Foo.COM', port: 22 })
  })
  it('bracketed IPv6 with port', () => {
    expect(parseTarget('u@[::1]:2200', 'me')).toEqual({ username: 'u', host: '::1', port: 2200 })
  })
  it('bracketed IPv6 without port', () => {
    expect(parseTarget('[::1]', 'me')).toEqual({ username: 'me', host: '::1', port: 22 })
  })
  it('bare IPv6', () => {
    expect(parseTarget('fe80::1', 'me')).toEqual({ username: 'me', host: 'fe80::1', port: 22 })
  })
  it('splits user on last @', () => {
    expect(parseTarget('a@b@host', 'me')).toEqual({ username: 'a@b', host: 'host', port: 22 })
  })
  it('rejects bad input', () => {
    for (const s of [
      '',
      '   ',
      'a b',
      'a@b:99999',
      'a@b:0',
      'a@b:x',
      'a@b:',
      'a@',
      '@host',
      'h/x',
      'a b@host',
      '[::1',
      '[::1]x',
      '[::1]:'
    ]) {
      expect(parseTarget(s, 'me'), s).toBeNull()
    }
  })
})
