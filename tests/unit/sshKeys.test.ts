import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { generateKey, installScript, isKeyName, listKeys } from '../../src/main/sshKeys'

let dir: string
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-keys-'))
})
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

test('creates ed25519 keys, lists them, never overwrites', () => {
  const k = generateKey(dir, { name: 'id_test', comment: 'me@pc', passphrase: null })
  expect(k).toMatchObject({
    name: 'id_test',
    type: 'ssh-ed25519',
    comment: 'me@pc',
    encrypted: false
  })
  expect(k.fingerprint).toMatch(/^SHA256:[A-Za-z0-9+/]{43}$/)
  const e = generateKey(dir, { name: 'id_secret', comment: '', passphrase: 'pw' })
  expect(e.encrypted).toBe(true)
  expect(listKeys(dir).map((x) => x.name)).toEqual(['id_secret', 'id_test'])
  expect(() => generateKey(dir, { name: 'id_test', comment: '', passphrase: null })).toThrow(
    'FS_EXISTS'
  )
  expect(() => generateKey(dir, { name: '../x', comment: '', passphrase: null })).toThrow(
    'INVALID_ARGS'
  )
  expect(() => generateKey(dir, { name: 'ok', comment: "a'b", passphrase: null })).toThrow(
    'INVALID_ARGS'
  )
  expect(isKeyName('id_rsa.pub')).toBe(false)
})

const wsl = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'wsl.exe')

test.runIf(process.platform === 'win32' && fs.existsSync(wsl))(
  'the install script adds a key once with strict permissions (real sh)',
  () => {
    const home = `/tmp/fuyplex-keytest-${process.pid}`
    const line = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExample it's-me"
    const run = (): string =>
      spawnSync(wsl, ['sh', '-s'], {
        input: `export HOME=${home}\nmkdir -p $HOME\n${installScript(line)}\n`,
        encoding: 'utf8'
      }).stdout
    try {
      expect(run()).toContain('FUYPLEX_ADDED')
      expect(run()).toContain('FUYPLEX_PRESENT')
      const check = spawnSync(
        wsl,
        [
          'sh',
          '-c',
          `stat -c %a ${home}/.ssh ${home}/.ssh/authorized_keys; cat ${home}/.ssh/authorized_keys`
        ],
        { encoding: 'utf8' }
      ).stdout
      expect(check.split('\n').slice(0, 3)).toEqual(['700', '600', line])
    } finally {
      spawnSync(wsl, ['sh', '-c', `rm -rf ${home}`])
    }
  },
  30000
)
