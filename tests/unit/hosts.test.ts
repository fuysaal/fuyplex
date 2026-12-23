import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { HostStore, type Cipher } from '../../src/main/store/hosts'
import type { HostInput } from '../../src/shared/types'

const fakeCipher = (available = true): Cipher => ({
  available: () => available,
  encrypt: (s) => Buffer.from('enc:' + s.split('').reverse().join('')),
  decrypt: (b) => {
    const s = b.toString()
    if (!s.startsWith('enc:')) throw new Error('bad blob')
    return s.slice(4).split('').reverse().join('')
  }
})

const input = (o: Partial<HostInput> = {}): HostInput => ({
  name: 'box',
  host: 'example.com',
  port: 22,
  username: 'root',
  group: null,
  auth: 'password',
  keyPath: null,
  ...o
})

let dir: string
let file: string
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-hosts-'))
  file = path.join(dir, 'hosts.json')
})
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true })
  vi.restoreAllMocks()
})

describe('HostStore', () => {
  it('encrypts secret on disk, list has hasSecret and no secret', () => {
    const s = new HostStore(file, fakeCipher())
    const h = s.save(input({ secret: 'hunter2pass' }))
    expect(fs.readFileSync(file, 'utf8')).not.toContain('hunter2pass')
    const listed = s.list()
    expect(listed).toHaveLength(1)
    expect(listed[0].hasSecret).toBe(true)
    expect(listed[0]).not.toHaveProperty('secret')
    expect(h.id).toBeTruthy()
    expect(s.getSecret(h.id)).toBe('hunter2pass')
  })

  it('undefined keeps secret, null removes it', () => {
    const s = new HostStore(file, fakeCipher())
    const h = s.save(input({ secret: 'abc' }))
    const kept = s.save(input({ id: h.id, name: 'renamed' }))
    expect(kept.hasSecret).toBe(true)
    expect(s.getSecret(h.id)).toBe('abc')
    const removed = s.save(input({ id: h.id, secret: null }))
    expect(removed.hasSecret).toBe(false)
    expect(s.getSecret(h.id)).toBeNull()
  })

  it('persists across instances', () => {
    const h = new HostStore(file, fakeCipher()).save(input({ secret: 'x' }))
    const s2 = new HostStore(file, fakeCipher())
    expect(s2.list()[0].id).toBe(h.id)
    expect(s2.getSecret(h.id)).toBe('x')
  })

  it('rejects invalid input with INVALID_HOST', () => {
    const s = new HostStore(file, fakeCipher())
    const bad: Partial<HostInput>[] = [
      { port: 0 },
      { port: 65536 },
      { port: 22.5 },
      { name: '   ' },
      { name: 'a'.repeat(101) },
      { host: 'has space' },
      { host: '-oProxyCommand=calc' },
      { username: '-oProxyCommand=calc' },
      { username: 'x\nProxyCommand calc' },
      { host: '' },
      { username: ' ' },
      { auth: 'key', keyPath: null },
      { auth: 'key', keyPath: 'relative/key' },
      { auth: 'bogus' as never },
      { id: 'does-not-exist' }
    ]
    for (const b of bad) expect(() => s.save(input(b))).toThrow('INVALID_HOST')
    expect(s.list()).toHaveLength(0)
  })

  it('normalizes fields', () => {
    const s = new HostStore(file, fakeCipher())
    const h = s.save(
      input({ name: ' n ', host: ' h.io ', username: ' u ', group: '', keyPath: 'ignored' })
    )
    expect(h).toMatchObject({ name: 'n', host: 'h.io', username: 'u', group: null, keyPath: null })
    const key = process.platform === 'win32' ? 'C:/Users/me/id_ed25519' : '/home/me/.ssh/id_ed25519'
    const k = s.save(input({ auth: 'key', keyPath: key }))
    expect(k.keyPath).toBe(key)
  })

  it('SECRETS_UNAVAILABLE when cipher unavailable and secret set', () => {
    const s = new HostStore(file, fakeCipher(false))
    expect(() => s.save(input({ secret: 'x' }))).toThrow('SECRETS_UNAVAILABLE')
    expect(() => s.save(input())).not.toThrow()
  })

  it('remove deletes; unknown id is no-op', () => {
    const s = new HostStore(file, fakeCipher())
    const h = s.save(input())
    s.remove('nope')
    expect(s.list()).toHaveLength(1)
    s.remove(h.id)
    expect(s.list()).toHaveLength(0)
  })

  it('corrupt file gives empty list and .bak', () => {
    fs.writeFileSync(file, '{not json')
    const s = new HostStore(file, fakeCipher())
    expect(s.list()).toEqual([])
    expect(fs.existsSync(file + '.bak')).toBe(true)
  })

  it('loads only valid entries from foreign shape', () => {
    const good = {
      id: 'g1',
      name: 'good',
      host: 'h',
      port: 22,
      username: 'u',
      group: null,
      auth: 'agent',
      keyPath: null
    }
    fs.writeFileSync(
      file,
      JSON.stringify({ version: 1, hosts: [{ id: 5, name: 'bad' }, good, null] })
    )
    const s = new HostStore(file, fakeCipher())
    expect(s.list().map((h) => h.id)).toEqual(['g1'])
  })

  it('getSecret returns null and logs when blob fails to decrypt', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const h = new HostStore(file, fakeCipher()).save(input({ secret: 'x' }))
    const broken: Cipher = {
      available: () => true,
      encrypt: () => Buffer.alloc(0),
      decrypt: () => {
        throw new Error('dpapi')
      }
    }
    const s = new HostStore(file, broken)
    expect(s.getSecret(h.id)).toBeNull()
    expect(err).toHaveBeenCalled()
    expect(s.getSecret('unknown')).toBeNull()
  })
})

describe('HostStore secret rules', () => {
  it('password -> agent drops secret on disk', () => {
    const s = new HostStore(file, fakeCipher())
    const h = s.save(input({ secret: 'pw' }))
    const r = s.save(input({ id: h.id, auth: 'agent' }))
    expect(r.hasSecret).toBe(false)
    expect(fs.readFileSync(file, 'utf8')).not.toContain('"secret"')
  })

  it('password -> key with undefined secret drops it', () => {
    const s = new HostStore(file, fakeCipher())
    const h = s.save(input({ secret: 'pw' }))
    const r = s.save(
      input({ id: h.id, auth: 'key', keyPath: process.platform === 'win32' ? 'C:/k' : '/k' })
    )
    expect(r.hasSecret).toBe(false)
    expect(s.getSecret(h.id)).toBeNull()
  })

  it('agent host with string secret is INVALID_HOST', () => {
    const s = new HostStore(file, fakeCipher())
    expect(() => s.save(input({ auth: 'agent', secret: 'x' }))).toThrow('INVALID_HOST')
  })

  it('empty string secret means no secret', () => {
    const s = new HostStore(file, fakeCipher())
    expect(s.save(input({ secret: '' })).hasSecret).toBe(false)
  })

  it('strips unknown keys from file', () => {
    const e = {
      id: 'g',
      name: 'n',
      host: 'h',
      port: 22,
      username: 'u',
      group: null,
      auth: 'agent',
      keyPath: null,
      password: 'plain'
    }
    fs.writeFileSync(file, JSON.stringify({ version: 1, hosts: [e] }))
    const s = new HostStore(file, fakeCipher())
    expect(s.list()[0]).not.toHaveProperty('password')
    s.save(input({ id: 'g', auth: 'agent' }))
    expect(fs.readFileSync(file, 'utf8')).not.toContain('plain')
  })

  it('memory unchanged when write fails', () => {
    const s = new HostStore(path.join(dir, 'a-file'), fakeCipher())
    fs.writeFileSync(path.join(dir, 'a-file'), '{"hosts":[]}')
    fs.mkdirSync(path.join(dir, 'a-file.tmp'))
    expect(() => s.save(input())).toThrow()
    expect(s.list()).toHaveLength(0)
  })
})

describe('HostStore protocols', () => {
  it('files without a protocol load as ssh hosts', () => {
    fs.writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        hosts: [
          {
            id: 'a',
            name: 'old',
            host: 'h',
            port: 22,
            username: 'u',
            group: null,
            auth: 'agent',
            keyPath: null
          }
        ]
      })
    )
    expect(new HostStore(file, fakeCipher()).list()[0].protocol).toBe('ssh')
  })
  it('saves an rdp host with optional user name and keeps its password encrypted', () => {
    const s = new HostStore(file, fakeCipher())
    const h = s.save(input({ protocol: 'rdp', port: 3389, username: '', secret: 'pw' }))
    expect(h).toMatchObject({ protocol: 'rdp', username: '', hasSecret: true })
    expect(new HostStore(file, fakeCipher()).list()[0].protocol).toBe('rdp')
    expect(fs.readFileSync(file, 'utf8')).not.toContain('"pw"')
  })
  it('rejects auth kinds that do not fit the protocol and unknown protocols', () => {
    const s = new HostStore(file, fakeCipher())
    expect(() => s.save(input({ protocol: 'rdp', auth: 'key', keyPath: 'C:\\k' }))).toThrow(
      'INVALID_HOST'
    )
    expect(() => s.save(input({ protocol: 'rdp', auth: 'agent' }))).toThrow('INVALID_HOST')
    expect(() => s.save(input({ protocol: 'telnet' as never }))).toThrow('INVALID_HOST')
    expect(() => s.save(input({ username: '' }))).toThrow('INVALID_HOST')
  })
  it('switching protocol drops the saved secret', () => {
    const s = new HostStore(file, fakeCipher())
    const h = s.save(input({ secret: 'pw' }))
    const r = s.save(input({ id: h.id, protocol: 'rdp', port: 3389 }))
    expect(r.hasSecret).toBe(false)
  })
})

describe('HostStore groups', () => {
  it('keeps empty groups across restarts and collects host groups', () => {
    const s = new HostStore(file, fakeCipher())
    s.save(input({ group: 'Prod' }))
    expect(s.addGroup('  Lab ')).toBe('Lab')
    const r = new HostStore(file, fakeCipher())
    expect(r.listGroups()).toEqual(['Prod', 'Lab'])
  })
  it('group names are case-insensitive; existing spelling wins', () => {
    const s = new HostStore(file, fakeCipher())
    s.addGroup('Prod')
    expect(s.addGroup('prod')).toBe('Prod')
    expect(s.save(input({ group: 'PROD' })).group).toBe('Prod')
    expect(s.listGroups()).toEqual(['Prod'])
  })
  it('rejects empty and over-long names', () => {
    const s = new HostStore(file, fakeCipher())
    expect(() => s.addGroup('  ')).toThrow('INVALID_GROUP')
    expect(() => s.addGroup('x'.repeat(61))).toThrow('INVALID_GROUP')
    expect(() => s.addGroup(5)).toThrow('INVALID_GROUP')
  })
  it('rename moves hosts; renaming onto another group merges', () => {
    const s = new HostStore(file, fakeCipher())
    const a = s.save(input({ name: 'a', group: 'Old' }))
    const b = s.save(input({ name: 'b', group: 'Dev' }))
    s.renameGroup('Old', 'New')
    expect(s.listGroups()).toEqual(['New', 'Dev'])
    expect(s.list().find((h) => h.id === a.id)!.group).toBe('New')
    s.renameGroup('New', 'dev')
    expect(s.listGroups()).toEqual(['Dev'])
    expect(s.list().map((h) => h.group)).toEqual(['Dev', 'Dev'])
    expect(b.group).toBe('Dev')
    expect(() => s.renameGroup('Missing', 'X')).toThrow('INVALID_GROUP')
  })
  it('removing a group keeps its hosts, ungrouped', () => {
    const s = new HostStore(file, fakeCipher())
    s.save(input({ group: 'Prod' }))
    s.removeGroup('Prod')
    expect(s.listGroups()).toEqual([])
    expect(s.list()).toHaveLength(1)
    expect(s.list()[0].group).toBeNull()
    expect(() => s.removeGroup('Missing')).not.toThrow()
  })
  it('moveHost moves into an existing, new or no group', () => {
    const s = new HostStore(file, fakeCipher())
    const h = s.save(input({ secret: 'pw' }))
    s.addGroup('Prod')
    expect(s.moveHost(h.id, 'prod').group).toBe('Prod')
    expect(s.moveHost(h.id, 'Lab').group).toBe('Lab')
    expect(s.listGroups()).toEqual(['Prod', 'Lab'])
    expect(s.moveHost(h.id, null).group).toBeNull()
    expect(s.getSecret(h.id)).toBe('pw')
    expect(() => s.moveHost('nope', null)).toThrow('INVALID_HOST')
    expect(() => s.moveHost(h.id, '')).toThrow('INVALID_GROUP')
  })
})

describe('HostStore jump hosts and port forwards', () => {
  it('stores forwards and a jump host; old files load with none', () => {
    const s = new HostStore(file, fakeCipher())
    const bastion = s.save(input({ name: 'bastion' }))
    const h = s.save(
      input({
        name: 'db',
        jumpHostId: bastion.id,
        forwards: [
          { type: 'L', bindPort: 15432, host: '127.0.0.1', port: 5432 },
          { type: 'D', bindPort: 1080, host: '', port: 0 },
          { type: 'R', bindPort: 8080, host: 'localhost', port: 3000 }
        ]
      })
    )
    const again = new HostStore(file, fakeCipher()).list().find((x) => x.id === h.id)!
    expect(again.jumpHostId).toBe(bastion.id)
    expect(again.forwards.map((f) => f.type)).toEqual(['L', 'D', 'R'])
    expect(s.list().find((x) => x.id === bastion.id)).toMatchObject({
      jumpHostId: null,
      forwards: []
    })
  })
  it('rejects bad forwards, a missing jump host and a host jumping through itself', () => {
    const s = new HostStore(file, fakeCipher())
    const a = s.save(input({ name: 'a' }))
    const bad = [
      { type: 'X', bindPort: 1, host: 'h', port: 1 },
      { type: 'L', bindPort: 0, host: 'h', port: 1 },
      { type: 'L', bindPort: 80, host: '', port: 1 },
      { type: 'L', bindPort: 80, host: 'a b', port: 1 }
    ]
    for (const f of bad) {
      expect(() => s.save(input({ forwards: [f as never] }))).toThrow('INVALID_HOST')
    }
    expect(() => s.save(input({ jumpHostId: 'nope' }))).toThrow('INVALID_HOST')
    expect(() => s.save(input({ id: a.id, name: 'a', jumpHostId: a.id }))).toThrow('INVALID_HOST')
    expect(() =>
      s.save(
        input({
          protocol: 'rdp',
          port: 3389,
          forwards: [{ type: 'D', bindPort: 1080, host: '', port: 0 }]
        })
      )
    ).toThrow('INVALID_HOST')
  })
  it('deleting a jump host clears it from the hosts that used it', () => {
    const s = new HostStore(file, fakeCipher())
    const j = s.save(input({ name: 'jump' }))
    const h = s.save(input({ name: 'inner', jumpHostId: j.id }))
    s.remove(j.id)
    expect(s.list().find((x) => x.id === h.id)?.jumpHostId).toBeNull()
  })
})

it('a jump host that becomes RDP is cleared from the hosts that used it', () => {
  const s = new HostStore(file, fakeCipher())
  const j = s.save(input({ name: 'jump' }))
  const h = s.save(input({ name: 'inner', jumpHostId: j.id }))
  s.save(input({ id: j.id, name: 'jump', protocol: 'rdp', port: 3389 }))
  expect(s.list().find((x) => x.id === h.id)?.jumpHostId).toBeNull()
})

describe('HostStore shortcuts', () => {
  it('saves a shortcut, keeps it unique and reads old files without one', () => {
    fs.writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        hosts: [
          {
            id: 'old',
            name: 'old',
            host: 'h',
            port: 22,
            username: 'u',
            group: null,
            auth: 'agent',
            keyPath: null
          }
        ]
      })
    )
    const s = new HostStore(file, fakeCipher())
    expect(s.list()[0].hotkey).toBeNull()
    const a = s.save(input({ name: 'a', hotkey: 'ctrl+alt+1' }))
    expect(a.hotkey).toBe('ctrl+alt+1')
    expect(new HostStore(file, fakeCipher()).list().find((h) => h.id === a.id)?.hotkey).toBe(
      'ctrl+alt+1'
    )
    expect(() => s.save(input({ name: 'b', hotkey: 'ctrl+alt+1' }))).toThrow('HOTKEY_TAKEN')
    // Saving the same host again keeps its own shortcut.
    expect(s.save(input({ id: a.id, name: 'a2', hotkey: 'ctrl+alt+1' })).hotkey).toBe('ctrl+alt+1')
    expect(() => s.save(input({ name: 'c', hotkey: 'Ctrl+Alt+2' }))).toThrow('INVALID_HOST')
    expect(() => s.save(input({ name: 'c', hotkey: 'ctrl+' }))).toThrow('INVALID_HOST')
    expect(s.save(input({ id: a.id, name: 'a', hotkey: null })).hotkey).toBeNull()
  })

  it('drops an invalid stored shortcut', () => {
    fs.writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        hosts: [
          {
            id: 'x',
            name: 'x',
            host: 'h',
            port: 22,
            username: 'u',
            group: null,
            auth: 'agent',
            keyPath: null,
            hotkey: 'nonsense+'
          }
        ]
      })
    )
    expect(new HostStore(file, fakeCipher()).list()[0].hotkey).toBeNull()
  })
})

describe('HostStore telnet, serial and X11', () => {
  it('stores each with its own rules', () => {
    const s = new HostStore(file, fakeCipher())
    const t = s.save(
      input({ name: 'switch', protocol: 'telnet', port: 23, username: '', auth: 'interactive' })
    )
    expect(t).toMatchObject({ protocol: 'telnet', port: 23, x11: false, serial: null })
    const line = {
      baudRate: 115200,
      dataBits: 8 as const,
      parity: 'none' as const,
      stopBits: 1 as const
    }
    const c = s.save(
      input({
        name: 'router',
        protocol: 'serial',
        host: 'com3',
        port: 0,
        username: '',
        auth: 'interactive',
        serial: line
      })
    )
    expect(c).toMatchObject({ host: 'COM3', port: 0, serial: line })
    expect(() =>
      s.save(
        input({
          name: 'x',
          protocol: 'serial',
          host: 'COM3',
          port: 0,
          auth: 'interactive',
          serial: null
        })
      )
    ).toThrow('INVALID_HOST')
    expect(() =>
      s.save(
        input({
          name: 'x',
          protocol: 'serial',
          host: '\\\\.\\pipe\\x',
          port: 0,
          auth: 'interactive',
          serial: line
        })
      )
    ).toThrow('INVALID_HOST')
    expect(() => s.save(input({ name: 'x', protocol: 'telnet', auth: 'password' }))).toThrow(
      'INVALID_HOST'
    )
    const x = s.save(input({ name: 'gui', x11: true }))
    expect(x.x11).toBe(true)
    expect(() =>
      s.save(input({ name: 'y', protocol: 'telnet', port: 23, auth: 'interactive', x11: true }))
    ).toThrow('INVALID_HOST')
    expect(new HostStore(file, fakeCipher()).list().find((h) => h.id === c.id)?.serial).toEqual(
      line
    )
  })
})

describe('environment tags', () => {
  it('saves, keeps when omitted, clears with null, refuses unknown, survives a reload', () => {
    const s = new HostStore(file, fakeCipher())
    const h = s.save(input({ tag: 'prod' }))
    expect(h.tag).toBe('prod')
    expect(s.save(input({ id: h.id, name: 'renamed' })).tag).toBe('prod')
    expect(new HostStore(file, fakeCipher()).list()[0].tag).toBe('prod')
    expect(s.save(input({ id: h.id, tag: null })).tag).toBeNull()
    expect(() => s.save(input({ tag: 'evil' as never }))).toThrow('INVALID_HOST')
  })
  it('hosts saved before tags load with none', () => {
    fs.writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        groups: [],
        hosts: [
          {
            id: 'a',
            name: 'old',
            host: 'x',
            port: 22,
            username: 'u',
            group: null,
            auth: 'password',
            keyPath: null
          }
        ]
      })
    )
    expect(new HostStore(file, fakeCipher()).list()[0].tag).toBeNull()
  })
})

describe('HostStore password manager references', () => {
  const kp = { kind: 'keepassxc' as const, database: 'C:\\k.kdbx', entry: 'web', keyFile: null }

  it('a reference replaces the saved password, survives a reload and can be dropped', () => {
    const s = new HostStore(file, fakeCipher())
    const h = s.save(input({ secret: 'hunter2pass' }))
    const v = s.save(input({ id: h.id, vault: kp }))
    expect(v.vault).toEqual(kp)
    expect(v.hasSecret).toBe(false)
    expect(s.getSecret(h.id)).toBeNull()
    expect(fs.readFileSync(file, 'utf8')).toContain('"keepassxc"')
    expect(new HostStore(file, fakeCipher()).list()[0].vault).toEqual(kp)
    // undefined keeps it, null removes it.
    expect(s.save(input({ id: h.id, name: 'r' })).vault).toEqual(kp)
    expect(s.save(input({ id: h.id, vault: null })).vault).toBeNull()
  })

  it('refuses a bad reference or one on a host that cannot use it', () => {
    const s = new HostStore(file, fakeCipher())
    expect(() => s.save(input({ vault: { kind: 'bitwarden', item: '--raw' } as never }))).toThrow(
      'INVALID_HOST'
    )
    expect(() => s.save(input({ auth: 'agent', vault: kp }))).toThrow('INVALID_HOST')
  })

  it('a hand-edited file with a broken reference loads without it', () => {
    new HostStore(file, fakeCipher()).save(input({ vault: kp }))
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
    const list = Array.isArray(raw) ? raw : raw.hosts
    list[0].vault = { kind: 'keepassxc', database: 'x', entry: 'a\nb', keyFile: null }
    fs.writeFileSync(file, JSON.stringify(raw))
    expect(new HostStore(file, fakeCipher()).list()[0].vault).toBeNull()
  })
})

describe('the root password of a host', () => {
  const open = (): HostStore => new HostStore(file, fakeCipher())

  it('is kept apart from the login password and never listed', () => {
    const s = open()
    const h = s.save(input({ username: 'alice', secret: 'pw', elevate: 'su', rootSecret: 'r00t' }))
    expect(h).toMatchObject({ elevate: 'su', hasRootSecret: true, hasSecret: true })
    expect(JSON.stringify(s.list())).not.toContain('r00t')
    expect(fs.readFileSync(file, 'utf8')).not.toContain('r00t')
    const again = open()
    expect(again.getRootSecret(h.id)).toBe('r00t')
    expect(again.getSecret(h.id)).toBe('pw')
  })

  it('stays when not given, goes with null, and when su becomes sudo', () => {
    const s = open()
    const base = input({ username: 'alice', elevate: 'su' })
    const h = s.save({ ...base, rootSecret: 'r00t' })
    expect(s.save({ ...base, id: h.id }).hasRootSecret).toBe(true)
    expect(s.save({ ...base, id: h.id, elevate: 'sudo' }).hasRootSecret).toBe(false)
    s.save({ ...base, id: h.id, rootSecret: 'r00t' })
    expect(s.save({ ...base, id: h.id, rootSecret: null }).hasRootSecret).toBe(false)
    s.save({ ...base, id: h.id, rootSecret: 'r00t' })
    expect(s.save({ ...base, id: h.id, elevate: null }).hasRootSecret).toBe(false)
  })

  it('goes through a change of the master password with the others', () => {
    const s = open()
    const h = s.save(input({ secret: 'pw', elevate: 'su', rootSecret: 'r00t' }))
    const all = s.allSecrets()
    expect([...all.values()].sort()).toEqual(['pw', 'r00t'])
    s.rewriteSecrets(all)
    expect(s.getRootSecret(h.id)).toBe('r00t')
    expect(s.getSecret(h.id)).toBe('pw')
  })
})
