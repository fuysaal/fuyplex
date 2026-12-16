import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { KnownHosts, fingerprint } from '../../src/main/store/knownHosts'

let dir: string
let file: string
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-kh-'))
  file = path.join(dir, 'sub', 'known_hosts')
})
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

describe('KnownHosts', () => {
  it('new / match / changed', () => {
    const kh = new KnownHosts(file)
    expect(kh.check('h', 22, 'SHA256:a')).toBe('new')
    expect(kh.get('h', 22)).toBeNull()
    kh.trust('h', 22, 'SHA256:a')
    expect(kh.check('h', 22, 'SHA256:a')).toBe('match')
    expect(kh.check('h', 22, 'SHA256:b')).toBe('changed')
    expect(kh.check('h', 2222, 'SHA256:b')).toBe('new')
  })
  it('persists across instances, host case-insensitive', () => {
    new KnownHosts(file).trust('Example.COM', 22, 'SHA256:a')
    const kh = new KnownHosts(file)
    expect(kh.get('example.com', 22)).toBe('SHA256:a')
    expect(kh.check('EXAMPLE.com', 22, 'SHA256:a')).toBe('match')
    expect(fs.readFileSync(file, 'utf8')).toBe('example.com:22 SHA256:a\n')
  })
  it('trust replaces existing entry', () => {
    const kh = new KnownHosts(file)
    kh.trust('h', 22, 'SHA256:a')
    kh.trust('h', 22, 'SHA256:b')
    expect(new KnownHosts(file).get('h', 22)).toBe('SHA256:b')
    expect(fs.readFileSync(file, 'utf8').trim().split('\n')).toHaveLength(1)
  })
  it('IPv6 hosts use bracket key', () => {
    new KnownHosts(file).trust('::1', 22, 'SHA256:a')
    expect(fs.readFileSync(file, 'utf8')).toBe('[::1]:22 SHA256:a\n')
    expect(new KnownHosts(file).check('::1', 22, 'SHA256:a')).toBe('match')
  })
  it('hand-edited lines are normalized on load', () => {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(
      file,
      'Example.COM:22 SHA256:x\n[other.com]:22 SHA256:x\n[FE80::1]:22 SHA256:x\ntab.com:22\tSHA256:x\nws.com:22 SHA256:x  \n'
    )
    const kh = new KnownHosts(file)
    for (const h of ['example.com', 'other.com', 'fe80::1', 'tab.com', 'ws.com']) {
      expect(kh.check(h, 22, 'SHA256:y'), h).toBe('changed')
      expect(kh.check(h, 22, 'SHA256:x'), h).toBe('match')
    }
  })
  it('failed write does not pin host in memory', () => {
    const kh = new KnownHosts(file)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.mkdirSync(file) // rename onto a directory fails
    expect(() => kh.trust('h', 22, 'SHA256:a')).toThrow()
    expect(kh.get('h', 22)).toBeNull()
    expect(fs.existsSync(file + '.tmp')).toBe(false)
  })
  it('ignores garbage lines, missing file is empty', () => {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, 'garbage\n\nh:22 SHA256:a\nh:x SHA256:b\n')
    const kh = new KnownHosts(file)
    expect(kh.get('h', 22)).toBe('SHA256:a')
    expect(new KnownHosts(path.join(dir, 'nope')).get('h', 22)).toBeNull()
  })
})

describe('fingerprint', () => {
  it('is OpenSSH-style sha256 base64 without padding', () => {
    const key = Buffer.from('fixed-host-key-blob')
    const fp = fingerprint(key)
    expect(fp.startsWith('SHA256:')).toBe(true)
    expect(fp).not.toContain('=')
    expect(fp).toBe(
      'SHA256:' + createHash('sha256').update(key).digest('base64').replace(/=+$/, '')
    )
  })
})
