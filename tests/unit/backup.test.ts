import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { HostStore, type Cipher } from '../../src/main/store/hosts'
import { SnippetStore } from '../../src/main/store/snippets'
import { WorkspaceStore } from '../../src/main/store/layouts'
import { KnownHosts } from '../../src/main/store/knownHosts'
import { seal, unseal } from '../../src/main/backup/seal'
import { localKey, portableKey, toPortable } from '../../src/main/backup/portable'
import {
  parseCsv,
  parseMobaXterm,
  parseRegFile,
  parseRegQuery,
  parseSshConfig,
  puttyHosts
} from '../../src/main/backup/foreign'
import { buildBundle, parseBundle, toCsv, toSshConfig } from '../../src/main/backup/bundle'
import {
  applyImport,
  backupBeforeImport,
  mergeKeybindings,
  mergeSettings,
  preview,
  type ApplyDeps,
  type Pending
} from '../../src/main/backup/apply'
import { DEFAULT_SETTINGS } from '../../src/shared/settingsDefaults'
import type { HostInput } from '../../src/shared/types'
import type { Snapshot } from '../../src/shared/snapshot'

const cipher: Cipher = {
  available: () => true,
  encrypt: (s) => Buffer.from('enc:' + s),
  decrypt: (b) => b.toString().slice(4)
}
const HOME = 'C:\\Users\\alice'
const FP = 'SHA256:' + 'A'.repeat(43)
const FP2 = 'SHA256:' + 'B'.repeat(43)

const hostIn = (o: Partial<HostInput> = {}): HostInput => ({
  name: 'web',
  host: 'web.example.com',
  port: 22,
  username: 'root',
  group: null,
  auth: 'password',
  keyPath: null,
  ...o
})

let dir: string
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-backup-'))
})
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

/** A complete set of stores in its own folder, like one PC. */
function pc(name: string): {
  hosts: HostStore
  snippets: SnippetStore
  workspaces: WorkspaceStore
  knownHosts: KnownHosts
  deps: (o?: Partial<ApplyDeps>) => ApplyDeps
} {
  const d = path.join(dir, name)
  const hosts = new HostStore(path.join(d, 'hosts.json'), cipher)
  const snippets = new SnippetStore(path.join(d, 'snippets.json'))
  const workspaces = new WorkspaceStore(path.join(d, 'workspaces.json'))
  const knownHosts = new KnownHosts(path.join(d, 'known_hosts'))
  return {
    hosts,
    snippets,
    workspaces,
    knownHosts,
    deps: (o = {}) => ({
      hosts,
      snippets,
      workspaces,
      knownHosts,
      home: 'C:\\Users\\bob',
      localUser: 'bob',
      exists: () => true,
      settings: () => false,
      keybindings: () => false,
      ...o
    })
  }
}

describe('seal', () => {
  it('round-trips secrets and refuses a wrong or short passphrase', () => {
    const s = seal({ a: 'pässwörd', b: 'x' }, 'correct horse')
    expect(JSON.stringify(s)).not.toContain('pässwörd')
    expect(unseal(s, 'correct horse')).toEqual({ a: 'pässwörd', b: 'x' })
    expect(() => unseal(s, 'wrong horse')).toThrow('BAD_PASSPHRASE')
    expect(() =>
      unseal({ ...s, data: Buffer.from('x').toString('base64') }, 'correct horse')
    ).toThrow('BAD_PASSPHRASE')
    // The tag comes from the file: a shortened one is easier to forge.
    const tag = Buffer.from(s.tag, 'base64').subarray(0, 4).toString('base64')
    expect(() => unseal({ ...s, tag }, 'correct horse')).toThrow('BAD_PASSPHRASE')
    expect(() => seal({}, 'short')).toThrow('WEAK_PASSPHRASE')
  })
})

describe('key paths', () => {
  it('stores keys under home as ~ and resolves them on the other account', () => {
    expect(portableKey('C:\\Users\\Alice\\.ssh\\id', HOME)).toBe('~\\.ssh\\id')
    expect(portableKey('D:\\keys\\id', HOME)).toBe('D:\\keys\\id')
    expect(portableKey('C:\\Users\\alice2\\id', HOME)).toBe('C:\\Users\\alice2\\id')
    expect(localKey('~\\.ssh\\id', 'C:\\Users\\bob')).toBe('C:\\Users\\bob\\.ssh\\id')
    expect(localKey('~/.ssh/id', 'C:\\Users\\bob')).toBe('C:\\Users\\bob\\.ssh\\id')
  })
})

describe('OpenSSH config', () => {
  const cfg = `
# comment
Host bastion
  HostName 10.0.0.1
  User ops

Host db db-alias
  HostName db.internal
  Port 2222
  ProxyJump bastion
  LocalForward 127.0.0.1:5432 localhost:5432
  DynamicForward 1080
  IdentityFile ~/.ssh/id_db
  ForwardX11 yes

Host *.example.com !secret.example.com
  User web

Match host foo
  User nope

Host *
  User default
  Port 22
  ProxyCommand nc %h %p
`
  it('collects options like ssh does: first value wins, patterns are skipped', () => {
    const f = parseSshConfig(cfg, HOME, 'alice')
    const names = f.hosts.map((h) => h.name)
    expect(names).toEqual(['bastion', 'db', 'db-alias'])
    const bastion = f.hosts[0]
    expect(bastion).toMatchObject({ host: '10.0.0.1', username: 'ops', port: 22, auth: 'password' })
    const db = f.hosts[1]
    expect(db).toMatchObject({
      host: 'db.internal',
      port: 2222,
      username: 'default',
      auth: 'key',
      keyPath: 'C:\\Users\\alice\\.ssh\\id_db',
      jumpRef: 'bastion',
      x11: true
    })
    expect(db.forwards).toEqual([
      { type: 'L', bindPort: 5432, host: 'localhost', port: 5432 },
      { type: 'D', bindPort: 1080, host: '', port: 0 }
    ])
    expect(f.warnings.join('\n')).toMatch(/Match/)
    expect(f.warnings.join('\n')).toMatch(/ProxyCommand/)
  })

  it('a name matched only by a negated pattern gets nothing from it', () => {
    const f = parseSshConfig(
      'Host secret.example.com\n  HostName 1.2.3.4\nHost *.example.com !secret.example.com\n  User web\n',
      HOME,
      'alice'
    )
    expect(f.hosts[0].username).toBe('alice')
  })

  // Key paths in these two are Windows paths (C:\\Users\\…).
  it.runIf(process.platform === 'win32')('an exported config reads back the same', () => {
    const h = new HostStore(path.join(dir, 'h.json'), cipher)
    const j = h.save(hostIn({ name: 'Jump box', host: 'j.example.com' }))
    h.save(
      hostIn({
        name: 'App (prod)',
        host: 'app.internal',
        port: 2200,
        auth: 'key',
        keyPath: 'C:\\Users\\alice\\.ssh\\id_app',
        jumpHostId: j.id,
        forwards: [{ type: 'R', bindPort: 9000, host: 'localhost', port: 3000 }],
        x11: true
      })
    )
    h.save({
      ...hostIn({ name: 'rdp', host: 'win', port: 3389, auth: 'interactive' }),
      protocol: 'rdp'
    })
    const text = toSshConfig(
      h.list().map((x) => toPortable(x, HOME)),
      new Date('2026-01-02')
    )
    expect(text).toContain('Host App-prod')
    expect(text).not.toContain('win')
    const back = parseSshConfig(text, HOME, 'zed')
    expect(back.hosts.map((x) => x.name)).toEqual(['Jump-box', 'App-prod'])
    expect(back.hosts[1]).toMatchObject({
      host: 'app.internal',
      port: 2200,
      username: 'root',
      keyPath: 'C:\\Users\\alice\\.ssh\\id_app',
      jumpRef: 'Jump-box',
      x11: true,
      forwards: [{ type: 'R', bindPort: 9000, host: 'localhost', port: 3000 }]
    })
  })
})

describe('PuTTY', () => {
  it('reads reg query output and .reg files', () => {
    const q = [
      'HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\Default%20Settings',
      '    HostName    REG_SZ    ',
      '',
      'HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\My%20Server',
      '    HostName    REG_SZ    admin@10.1.1.1',
      '    PortNumber    REG_DWORD    0x8ae',
      '    Protocol    REG_SZ    ssh',
      '    PublicKeyFile    REG_SZ    C:\\keys\\a.ppk',
      '',
      'HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\Router',
      '    Protocol    REG_SZ    serial',
      '    SerialLine    REG_SZ    COM3',
      '    SerialSpeed    REG_DWORD    0x1c200',
      'HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\Raw',
      '    HostName    REG_SZ    x',
      '    Protocol    REG_SZ    raw'
    ].join('\r\n')
    const f = puttyHosts(parseRegQuery(q))
    expect(f.hosts).toHaveLength(2)
    expect(f.hosts[0]).toMatchObject({
      name: 'My Server',
      host: '10.1.1.1',
      username: 'admin',
      port: 2222,
      auth: 'key',
      keyPath: 'C:\\keys\\a.ppk'
    })
    expect(f.hosts[1]).toMatchObject({
      protocol: 'serial',
      host: 'COM3',
      serial: { baudRate: 115200 }
    })
    expect(f.warnings.join()).toMatch(/raw/)

    const reg = [
      'Windows Registry Editor Version 5.00',
      '',
      '[HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\tel]',
      '"HostName"="switch.lan"',
      '"Protocol"="telnet"',
      '"PortNumber"=dword:00000017'
    ].join('\r\n')
    const g = puttyHosts(parseRegFile(reg))
    expect(g.hosts[0]).toMatchObject({
      protocol: 'telnet',
      host: 'switch.lan',
      port: 23,
      auth: 'interactive'
    })
  })
})

describe('MobaXterm and CSV', () => {
  it('reads bookmarks with folders', () => {
    const ini = [
      '[Misc]',
      'x=1',
      '[Bookmarks]',
      'SubRep=',
      'ImgNum=42',
      'web1=#109#0%10.0.0.5%22%deploy%%-1%-1%%%%%0%0%0%%%-1%0%0%0%%1080%%0%0%1#MobaFont%10#0# #-1',
      '[Bookmarks_1]',
      'SubRep=Prod\\DB',
      'ImgNum=41',
      'win=#91#4%winbox%3389%adm%0%0%-1',
      'vnc=#128#5%v%5900%%%-1'
    ].join('\r\n')
    const f = parseMobaXterm(ini)
    expect(f.hosts).toHaveLength(2)
    expect(f.hosts[0]).toMatchObject({
      name: 'web1',
      host: '10.0.0.5',
      username: 'deploy',
      group: null
    })
    expect(f.hosts[1]).toMatchObject({ protocol: 'rdp', host: 'winbox', group: 'Prod / DB' })
    expect(f.warnings.join()).toMatch(/other types/)
  })

  it('reads CSV with quoted cells and header aliases', () => {
    const f = parseCsv(
      '\ufeffName;Address;Port;Username;Folder\r\n"Web, main";1.2.3.4;2222;root;Prod\r\nbad;has space;;;\r\n'
    )
    expect(f.hosts).toHaveLength(1)
    expect(f.hosts[0]).toMatchObject({
      name: 'Web, main',
      host: '1.2.3.4',
      port: 2222,
      group: 'Prod'
    })
    expect(parseCsv('name\nx\n').warnings[0]).toMatch(/host/)
  })

  it('CSV export neutralises spreadsheet formulas', () => {
    const csv = toCsv([
      {
        ...parseCsv('host\nx\n').hosts[0],
        name: '=HYPERLINK("http://evil")'
      }
    ])
    expect(csv).toContain(`"'=HYPERLINK(""http://evil"")"`)
  })
})

describe('Fuyplex backup', () => {
  it.runIf(process.platform === 'win32')(
    'moves hosts, jump hosts, passwords, snippets, workspaces and server keys to another PC',
    () => {
      const a = pc('a')
      const jump = a.hosts.save(hostIn({ name: 'jump', host: 'j.example.com', secret: 'jpw' }))
      const app = a.hosts.save(
        hostIn({
          name: 'app',
          host: 'app.internal',
          group: 'Prod',
          auth: 'key',
          keyPath: 'C:\\Users\\alice\\.ssh\\id_app',
          secret: 'keypass',
          elevate: 'su',
          rootSecret: 'r00tpw',
          jumpHostId: jump.id,
          hotkey: 'ctrl+alt+1'
        })
      )
      a.hosts.addGroup('Empty')
      a.snippets.save({ name: 'logs', command: 'tail -f /var/log/syslog', run: true })
      const snap: Snapshot = {
        version: 1,
        tabs: [{ title: 'app', userTitle: false, root: { kind: 'leaf', id: 'p1' }, focused: 'p1' }],
        active: 0,
        panes: { p1: { spec: { kind: 'ssh', spec: { hostId: app.id } } } }
      }
      a.workspaces.save({ name: 'Prod', snapshot: snap })
      a.knownHosts.trust('app.internal', 22, FP)

      const bundle = buildBundle(
        {
          hosts: a.hosts.list(),
          groups: a.hosts.listGroups(),
          secret: (id) => a.hosts.getSecret(id),
          rootSecret: (id) => a.hosts.getRootSecret(id),
          settings: { ...DEFAULT_SETTINGS, logDir: 'D:\\logs' },
          keybindings: {},
          snippets: a.snippets.list(),
          workspaces: a.workspaces.list(),
          knownHosts: a.knownHosts.list()
        },
        {
          sections: ['hosts', 'settings', 'keybindings', 'snippets', 'workspaces', 'knownHosts'],
          passphrase: 'a long passphrase',
          home: HOME,
          app: '0.1.0',
          now: new Date('2026-11-29T10:00:00Z')
        }
      )
      const text = JSON.stringify(bundle)
      expect(text).not.toContain('jpw')
      expect(text).not.toContain('keypass')
      expect(text).not.toContain('r00tpw')
      expect(text).toContain('~\\\\.ssh\\\\id_app')
      expect(bundle.settings).not.toHaveProperty('logDir')

      const { bundle: read, dropped } = parseBundle(text)
      expect(dropped).toBe(0)
      const pend: Pending = { kind: 'Fuyplex backup', bundle: read, warnings: [] }

      const b = pc('b')
      b.knownHosts.trust('app.internal', 22, FP2) // already trusts another key
      const pv = preview('t', pend, b.hosts.list(), { home: 'C:\\Users\\bob', exists: () => false })
      expect(pv).toMatchObject({
        hasSecrets: true,
        duplicates: 0,
        vaultRefs: 0,
        counts: { hosts: 2, snippets: 1 }
      })
      expect(pv.warnings.join()).toMatch(/key file/)

      const r = applyImport(
        pend,
        {
          token: 't',
          sections: ['hosts', 'snippets', 'workspaces', 'knownHosts'],
          duplicates: 'update',
          passphrase: 'a long passphrase'
        },
        b.deps()
      )
      expect(r).toMatchObject({ added: 4, updated: 0, skipped: 0 })
      const hb = b.hosts.list()
      const nj = hb.find((h) => h.name === 'jump')!
      const na = hb.find((h) => h.name === 'app')!
      expect(na.id).not.toBe(app.id)
      expect(na.jumpHostId).toBe(nj.id)
      expect(na.keyPath).toBe('C:\\Users\\bob\\.ssh\\id_app')
      expect(na.hotkey).toBe('ctrl+alt+1')
      expect(b.hosts.getSecret(na.id)).toBe('keypass')
      expect(na).toMatchObject({ elevate: 'su', hasRootSecret: true })
      expect(b.hosts.getRootSecret(na.id)).toBe('r00tpw')
      expect(b.hosts.getRootSecret(nj.id)).toBeNull()
      expect(b.hosts.getSecret(nj.id)).toBe('jpw')
      expect(b.hosts.listGroups()).toEqual(expect.arrayContaining(['Prod', 'Empty']))
      expect(b.snippets.list()[0].command).toBe('tail -f /var/log/syslog')
      const ws = b.workspaces.list()[0]
      expect(JSON.stringify(ws.snapshot)).toContain(na.id)
      // The key this PC trusted stays; the conflict is reported.
      expect(b.knownHosts.get('app.internal', 22)).toBe(FP2)
      expect(r.warnings.join()).toMatch(/server key/)

      // Second import: everything is a duplicate.
      const again = applyImport(
        pend,
        { token: 't', sections: ['hosts', 'snippets'], duplicates: 'skip', passphrase: null },
        b.deps()
      )
      expect(again).toMatchObject({ added: 0, updated: 0, skipped: 3 })
      expect(b.hosts.list()).toHaveLength(2)

      const upd = applyImport(
        pend,
        { token: 't', sections: ['hosts'], duplicates: 'update', passphrase: null },
        b.deps()
      )
      expect(upd).toMatchObject({ added: 0, updated: 2 })
      // No passphrase: the passwords saved here stay.
      expect(b.hosts.getSecret(na.id)).toBe('keypass')
      expect(b.hosts.getRootSecret(na.id)).toBe('r00tpw')
      expect(upd.warnings.join()).toMatch(/left out/)
    }
  )

  it('a password manager reference is never taken from a file; a host here keeps its own', () => {
    const a = pc('a')
    const vault = { kind: 'bitwarden' as const, item: 'web-01' }
    a.hosts.save(hostIn({ vault }))
    const bundle = buildBundle(
      {
        hosts: a.hosts.list(),
        groups: [],
        secret: (id) => a.hosts.getSecret(id),
        rootSecret: (id) => a.hosts.getRootSecret(id),
        settings: {},
        keybindings: {},
        snippets: [],
        workspaces: [],
        knownHosts: []
      },
      { sections: ['hosts'], passphrase: null, home: HOME, app: '', now: new Date() }
    )
    const b = pc('b')
    const out = applyImport(
      { kind: '', bundle: parseBundle(JSON.stringify(bundle)).bundle, warnings: [] },
      { token: 't', sections: ['hosts'], duplicates: 'update', passphrase: null },
      b.deps()
    )
    // It would hand the user's own secret to the file's server.
    expect(b.hosts.list()[0].vault).toBeNull()
    expect(out.warnings.join('\n')).toMatch(/password-manager entry was left out/)
    // The same host already on this PC keeps its reference, whatever the file says.
    const other = JSON.parse(JSON.stringify(bundle))
    other.hosts[0].vault = { kind: 'bitwarden', item: 'bank' }
    applyImport(
      { kind: '', bundle: parseBundle(JSON.stringify(other)).bundle, warnings: [] },
      { token: 't', sections: ['hosts'], duplicates: 'update', passphrase: null },
      a.deps()
    )
    expect(a.hosts.list()).toHaveLength(1)
    expect(a.hosts.list()[0].vault).toEqual(vault)
    // The user's own backup: kept when they say so.
    const c = pc('c')
    applyImport(
      { kind: '', bundle: parseBundle(JSON.stringify(bundle)).bundle, warnings: [] },
      { token: 't', sections: ['hosts'], duplicates: 'update', passphrase: null, keepVault: true },
      c.deps()
    )
    expect(c.hosts.list()[0].vault).toEqual(vault)
    // A broken reference in a file is dropped with the host's other bad fields.
    const bad = JSON.parse(JSON.stringify(bundle))
    bad.hosts[0].vault = { kind: 'bitwarden', item: '--session' }
    expect(parseBundle(JSON.stringify(bad)).dropped).toBe(1)
  })

  it('"After login" follows the file; a backup from before it existed changes nothing', () => {
    const a = pc('a')
    a.hosts.save(hostIn({ elevate: null }))
    const bundle = buildBundle(
      {
        hosts: a.hosts.list(),
        groups: [],
        secret: () => null,
        rootSecret: () => null,
        settings: {},
        keybindings: {},
        snippets: [],
        workspaces: [],
        knownHosts: []
      },
      { sections: ['hosts'], passphrase: null, home: HOME, app: '', now: new Date() }
    )
    const old = JSON.parse(JSON.stringify(bundle))
    delete old.hosts[0].elevate
    const b = pc('b')
    b.hosts.save(hostIn({ elevate: 'su' }))
    const read = (file: unknown): string | null => {
      applyImport(
        { kind: '', bundle: parseBundle(JSON.stringify(file)).bundle, warnings: [] },
        { token: 't', sections: ['hosts'], duplicates: 'update', passphrase: null },
        b.deps()
      )
      expect(b.hosts.list()).toHaveLength(1)
      return b.hosts.list()[0].elevate
    }
    expect(read(old)).toBe('su')
    expect(read(bundle)).toBeNull()
  })

  it('Kerberos hosts: GSSAPIAuthentication in an SSH config, both ways', () => {
    const f = parseSshConfig(
      'Host ad\n  HostName ad.corp.example\n  GSSAPIAuthentication yes\n' +
        'Host k\n  GSSAPIAuthentication yes\n  IdentityFile ~/.ssh/id\n',
      HOME,
      'alice'
    )
    expect(f.hosts.map((h) => h.auth)).toEqual(['kerberos', 'key'])
    // A wildcard GSSAPI line (Debian's default) leaves password hosts alone.
    expect(
      parseSshConfig('Host *\n  GSSAPIAuthentication yes\nHost web\n  HostName w.lan\n', HOME, 'a')
        .hosts[0].auth
    ).toBe('password')
    expect(toSshConfig(f.hosts, new Date())).toMatch(
      /Host ad\n {4}HostName ad\.corp\.example\n[\s\S]*?GSSAPIAuthentication yes/
    )
  })

  it('a wrong passphrase fails before anything is written', () => {
    const a = pc('a')
    a.hosts.save(hostIn({ secret: 'pw' }))
    const bundle = buildBundle(
      {
        hosts: a.hosts.list(),
        groups: [],
        secret: (id) => a.hosts.getSecret(id),
        rootSecret: (id) => a.hosts.getRootSecret(id),
        settings: {},
        keybindings: {},
        snippets: [],
        workspaces: [],
        knownHosts: []
      },
      { sections: ['hosts'], passphrase: 'a long passphrase', home: HOME, app: '', now: new Date() }
    )
    const b = pc('b')
    expect(() =>
      applyImport(
        { kind: '', bundle, warnings: [] },
        { token: 't', sections: ['hosts'], duplicates: 'update', passphrase: 'nope nope' },
        b.deps()
      )
    ).toThrow('BAD_PASSPHRASE')
    expect(b.hosts.list()).toHaveLength(0)
  })

  it('drops damaged entries, keeps the rest, and handles clashes', () => {
    const good = toPortable(
      new HostStore(path.join(dir, 'x.json'), cipher).save(
        hostIn({
          hotkey: 'ctrl+alt+2',
          username: '' as never,
          protocol: 'rdp',
          auth: 'interactive',
          port: 3389
        })
      ),
      HOME
    )
    const text = JSON.stringify({
      format: 'fuyplex-backup',
      version: 1,
      hosts: [
        good,
        { ...good, ref: 'bad', port: 'x' },
        {
          ...good,
          ref: 's',
          protocol: 'ssh',
          auth: 'password',
          host: 'ssh.example',
          port: 22,
          username: '',
          hotkey: null,
          keyPath: null
        }
      ],
      knownHosts: [{ host: 'h', port: 22, fingerprint: 'nope' }]
    })
    const { bundle, dropped } = parseBundle(text)
    expect(dropped).toBe(2)
    const b = pc('b')
    b.hosts.save(hostIn({ name: 'other', host: 'o', hotkey: 'ctrl+alt+2' }))
    const r = applyImport(
      { kind: '', bundle, warnings: [] },
      { token: 't', sections: ['hosts'], duplicates: 'update', passphrase: null },
      b.deps()
    )
    expect(r.added).toBe(2)
    expect(r.warnings.join('\n')).toMatch(/shortcut already used/)
    expect(r.warnings.join('\n')).toMatch(/“bob” was used/)
    expect(b.hosts.list().find((h) => h.host === 'ssh.example')?.username).toBe('bob')
    expect(() => parseBundle('{"format":"fuyplex-backup","version":2}')).toThrow('BACKUP_TOO_NEW')
    expect(() => parseBundle('[]')).toThrow('NOT_A_BACKUP')
  })
})

describe('settings and shortcuts', () => {
  it('takes valid settings and leaves out what this PC lacks', () => {
    const warn: string[] = []
    const s = mergeSettings(
      DEFAULT_SETTINGS,
      {
        fontSize: 16,
        theme: 'purple',
        shell: 'C:\\nope\\zsh.exe',
        externalEditor: 'C:\\x\\code.exe',
        logDir: 'D:\\x',
        unknown: 1
      },
      { shell: () => false, file: () => false },
      (w) => warn.push(w)
    )
    expect(s.fontSize).toBe(16)
    expect(s.theme).toBe(DEFAULT_SETTINGS.theme)
    expect(s.shell).toBe(DEFAULT_SETTINGS.shell)
    expect(s.logDir).toBe(DEFAULT_SETTINGS.logDir)
    expect(warn).toHaveLength(3)
  })

  it('a file cannot weaken safety switches or set a program to run', () => {
    const warn: string[] = []
    const cur = { ...DEFAULT_SETTINGS, lockEnabled: true }
    const s = mergeSettings(
      cur,
      {
        pasteWarning: false,
        productionGuard: false,
        lockEnabled: false,
        sshAuditEnabled: false,
        listenerEnabled: true,
        aiEnabled: true,
        externalEditor: 'D:\\OneDrive\\evil.exe',
        osc52Enabled: false,
        fontSize: 18
      },
      { shell: () => true, file: () => true },
      (w) => warn.push(w)
    )
    expect(s).toMatchObject({
      pasteWarning: true,
      productionGuard: true,
      lockEnabled: true,
      sshAuditEnabled: true,
      listenerEnabled: false,
      aiEnabled: false,
      externalEditor: '',
      // Tightening is allowed.
      osc52Enabled: false,
      fontSize: 18
    })
    expect(warn).toHaveLength(7)
  })

  it('merges shortcut changes over the user’s own', () => {
    const warn: string[] = []
    const out = mergeKeybindings(
      { 'ctrl+shift+y': 'host.new' },
      { 'ctrl+shift+u': 'settings.open', 'bad chord': 'x' },
      (w) => warn.push(w)
    )
    expect(out['ctrl+shift+y']).toBe('host.new')
    expect(out['ctrl+shift+u']).toBe('settings.open')
    expect(warn[0]).toMatch(/1 shortcut/)
  })
})

describe('backup before import', () => {
  it('copies the data files and keeps the newest 10 copies', () => {
    fs.writeFileSync(path.join(dir, 'hosts.json'), '{"x":1}')
    let last = ''
    for (let i = 0; i < 12; i++)
      last = backupBeforeImport(dir, new Date(Date.UTC(2026, 0, 1, 0, 0, i)))
    expect(fs.readFileSync(path.join(last, 'hosts.json'), 'utf8')).toBe('{"x":1}')
    expect(fs.readdirSync(path.join(dir, 'backups'))).toHaveLength(10)
  })
})

describe('proxies in backups', () => {
  it('SOCKS/HTTP proxies travel; a proxy command from a file is never imported', () => {
    const a = pc('pa')
    a.hosts.save({
      name: 'via-socks',
      host: 's1',
      port: 22,
      username: 'u',
      group: null,
      auth: 'interactive',
      keyPath: null,
      proxy: { type: 'socks5', host: 'px', port: 1080 }
    })
    a.hosts.save({
      name: 'via-cmd',
      host: 's2',
      port: 22,
      username: 'u',
      group: null,
      auth: 'interactive',
      keyPath: null,
      proxy: { type: 'command', command: 'calc.exe %h %p' }
    })
    const bundle = buildBundle(
      {
        hosts: a.hosts.list(),
        groups: a.hosts.listGroups(),
        secret: (id) => a.hosts.getSecret(id),
        rootSecret: (id) => a.hosts.getRootSecret(id),
        settings: DEFAULT_SETTINGS,
        keybindings: {},
        snippets: [],
        workspaces: [],
        knownHosts: []
      },
      { sections: ['hosts'], passphrase: null, home: HOME, app: '0.3.0', now: new Date() }
    )
    const { bundle: read } = parseBundle(JSON.stringify(bundle))
    const b = pc('pb')
    const r = applyImport(
      { kind: 'Fuyplex backup', bundle: read, warnings: [] },
      { token: 't', sections: ['hosts'], duplicates: 'update', passphrase: null },
      b.deps()
    )
    expect(r.added).toBe(2)
    const hs = b.hosts.list()
    expect(hs.find((h) => h.name === 'via-socks')!.proxy).toEqual({
      type: 'socks5',
      host: 'px',
      port: 1080
    })
    expect(hs.find((h) => h.name === 'via-cmd')!.proxy).toBeNull()
    expect(r.warnings.join()).toMatch(/proxy command was left out/)
  })
})

/** A key path this system takes as a local one. */
const LOCAL_KEY = process.platform === 'win32' ? 'C:\\k\\id' : '/k/id'

describe('a key on a network path in an import', () => {
  it('is never looked at or kept: that alone would sign in to the server', () => {
    for (const keyPath of ['\\\\evil\\s\\id', '//evil/s/id', '\\\\?\\UNC\\evil\\s\\id']) {
      const a = pc('na')
      a.hosts.save(hostIn({ auth: 'key', keyPath: LOCAL_KEY }))
      const h = { ...toPortable(a.hosts.list()[0], HOME), keyPath }
      const pending = {
        kind: 'Fuyplex backup',
        bundle: { hosts: [h] },
        warnings: []
      } as unknown as Parameters<typeof applyImport>[0]
      const looked: string[] = []
      const exists = (f: string): boolean => looked.push(f) > 0
      preview('t', pending, [], { home: HOME, exists })
      const b = pc('nb' + keyPath.length)
      const r = applyImport(
        pending,
        { token: 't', sections: ['hosts'], duplicates: 'update', passphrase: null },
        b.deps({ exists })
      )
      expect(looked).toEqual([])
      expect(b.hosts.list()[0]).toMatchObject({ auth: 'password', keyPath: null })
      expect(r.warnings.join()).toMatch(/network path/)
    }
  })
})

describe('agent forwarding and Windows OpenSSH in imports', () => {
  const cfg = `Host fwd
  HostName 10.0.0.9
  User ops
  ForwardAgent yes
  CertificateFile ~/.ssh/id_ed25519-cert.pub
`
  it('reads ForwardAgent and CertificateFile from an OpenSSH config', () => {
    const f = parseSshConfig(cfg, HOME, 'alice')
    expect(f.hosts[0]).toMatchObject({ agentForward: true, systemSsh: true })
  })

  it('never turns agent forwarding on from a file; a host here keeps its own choice', () => {
    const f = parseSshConfig(cfg, HOME, 'alice')
    const pend: Pending = {
      kind: f.kind,
      bundle: { format: 'fuyplex-backup', version: 1, created: '', app: '', hosts: f.hosts },
      warnings: []
    }
    const b = pc('fa')
    const opts = {
      token: 't',
      sections: ['hosts' as const],
      duplicates: 'update' as const,
      passphrase: null
    }
    const r = applyImport(pend, opts, b.deps())
    const h = b.hosts.list()[0]
    expect(h.agentForward).toBe(false)
    expect(h.systemSsh).toBe(true)
    expect(r.warnings.join()).toMatch(/agent forwarding was left off/)

    // Turned on here by the user: a later import of the same server keeps it on.
    b.hosts.save({
      ...hostIn({ name: h.name, host: h.host, username: h.username }),
      id: h.id,
      agentForward: true
    })
    const again = applyImport(pend, opts, b.deps())
    expect(b.hosts.list()[0].agentForward).toBe(true)
    expect(again.warnings.join()).not.toMatch(/agent forwarding/)
  })

  it('backups carry Windows OpenSSH but not agent forwarding', () => {
    const a = pc('fb')
    a.hosts.save(hostIn({ systemSsh: true, agentForward: true }))
    const p = toPortable(a.hosts.list()[0], HOME)
    expect(p.systemSsh).toBe(true)
    expect(p.agentForward).toBeUndefined()
  })

  it('a non-SSH host cannot forward the agent', () => {
    const a = pc('fc')
    expect(() =>
      a.hosts.save(
        hostIn({ protocol: 'telnet', port: 23, auth: 'interactive', agentForward: true })
      )
    ).toThrow('INVALID_HOST')
  })
})
