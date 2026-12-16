import { describe, expect, test } from 'vitest'
import {
  looksLikeAnsible,
  parseAnsibleIni,
  parseFileZilla,
  parseJsonc,
  parseMremoteng,
  parseRdpFile,
  parseWinScpIni,
  parseWindowsTerminal,
  sshCommandLine,
  toAnsibleIni,
  toPuttyReg,
  toWindowsTerminal
} from '../../src/main/backup/formats'
import { parseRegFile, puttyHosts } from '../../src/main/backup/foreign'
import { toSshConfig } from '../../src/main/backup/bundle'
import { blankHost, type PortableHost } from '../../src/main/backup/portable'

type Row = Pick<PortableHost, 'name' | 'host' | 'port' | 'username' | 'group' | 'protocol'>
const pick = (h: Row): Row => ({
  name: h.name,
  host: h.host,
  port: h.port,
  username: h.username,
  group: h.group,
  protocol: h.protocol
})

describe('mRemoteNG', () => {
  const xml = `<?xml version="1.0" encoding="utf-8"?>
<mrng:Connections xmlns:mrng="http://mremoteng.org" Name="Connections" Export="false" EncryptionEngine="AES" FullFileEncryption="false" ConfVersion="2.6">
  <Node Name="Prod &amp; DMZ" Type="Container" Expanded="true">
    <Node Name="web-01" Type="Connection" Hostname="10.0.0.5" Protocol="SSH2" Port="2222" Username="root" Password="abc" />
    <Node Name="Linux" Type="Container">
      <Node Name="db" Type="Connection" Hostname="db.lan" Protocol="SSH2" Port="22" Username="" />
    </Node>
    <Node Name="dc" Type="Connection" Hostname="dc.lan" Protocol="RDP" Port="3389" Username="admin" Domain="CORP" />
  </Node>
  <Node Name="vnc" Type="Connection" Hostname="v.lan" Protocol="VNC" Port="5900" />
  <Node Name="sw" Type="Connection" Hostname="sw.lan" Protocol="Telnet" Port="23" Username="x" />
</mrng:Connections>`
  test('folders become groups, protocols map, others are skipped', () => {
    const r = parseMremoteng(xml)
    expect(r.hosts.map(pick)).toEqual([
      {
        name: 'web-01',
        host: '10.0.0.5',
        port: 2222,
        username: 'root',
        group: 'Prod & DMZ',
        protocol: 'ssh'
      },
      {
        name: 'db',
        host: 'db.lan',
        port: 22,
        username: '',
        group: 'Prod & DMZ/Linux',
        protocol: 'ssh'
      },
      {
        name: 'dc',
        host: 'dc.lan',
        port: 3389,
        username: 'CORP\\admin',
        group: 'Prod & DMZ',
        protocol: 'rdp'
      },
      { name: 'sw', host: 'sw.lan', port: 23, username: '', group: null, protocol: 'telnet' }
    ])
    expect(r.warnings.join(' ')).toMatch(/VNC/)
    expect(r.warnings.join(' ')).toMatch(/passwords are not imported/)
  })
  test('a fully encrypted file says how to save it readable', () => {
    const r = parseMremoteng('<mrng:Connections FullFileEncryption="true">QUJD</mrng:Connections>')
    expect(r.hosts).toEqual([])
    expect(r.warnings[0]).toMatch(/Encrypt complete connection file/)
  })
})

describe('FileZilla', () => {
  test('SFTP sites in folders; FTP skipped', () => {
    const xml = `<?xml version="1.0"?><FileZilla3><Servers>
<Folder expanded="1">Clients
  <Server><Host>sftp.acme.com</Host><Port>2022</Port><Protocol>1</Protocol><Type>0</Type><User>deploy</User><Pass encoding="base64">eA==</Pass><Name>Acme &lt;prod&gt;</Name>Acme &lt;prod&gt;</Server>
  <Server><Host>ftp.acme.com</Host><Port>21</Port><Protocol>0</Protocol><User>x</User>Old FTP</Server>
</Folder>
<Server><Host>nas.lan</Host><Port>22</Port><Protocol>1</Protocol><User>me</User>NAS</Server>
</Servers></FileZilla3>`
    const r = parseFileZilla(xml)
    expect(r.hosts.map(pick)).toEqual([
      {
        name: 'Acme <prod>',
        host: 'sftp.acme.com',
        port: 2022,
        username: 'deploy',
        group: 'Clients',
        protocol: 'ssh'
      },
      { name: 'NAS', host: 'nas.lan', port: 22, username: 'me', group: null, protocol: 'ssh' }
    ])
    expect(r.warnings.join(' ')).toMatch(/1 FTP/)
  })
})

describe('WinSCP', () => {
  test('sessions with folders, defaults, keys; FTP skipped', () => {
    const ini = `[Configuration\\Interface]
Foo=1
[Sessions\\Default%20Settings]
HostName=nothing
[Sessions\\Prod/web%2001]
HostName=web01.example.com
UserName=deploy
PortNumber=2200
PublicKeyFile=C:%5CUsers%5Cme%5C.ssh%5Cid_ed25519
[Sessions\\nas]
HostName=nas.lan
FSProtocol=0
[Sessions\\ftp-old]
HostName=ftp.lan
FSProtocol=5
`
    const r = parseWinScpIni(ini)
    expect(r.hosts.map(pick)).toEqual([
      {
        name: 'web 01',
        host: 'web01.example.com',
        port: 2200,
        username: 'deploy',
        group: 'Prod',
        protocol: 'ssh'
      },
      { name: 'nas', host: 'nas.lan', port: 22, username: '', group: null, protocol: 'ssh' }
    ])
    expect(r.hosts[0].auth).toBe('key')
    expect(r.hosts[0].keyPath).toBe('C:\\Users\\me\\.ssh\\id_ed25519')
    expect(r.warnings.join(' ')).toMatch(/1 FTP/)
  })
})

describe('Remote Desktop file', () => {
  test('address, port and user; name from the file', () => {
    const r = parseRdpFile(
      'screen mode id:i:2\r\nfull address:s:rdp.corp.lan:3390\r\nusername:s:CORP\\bob\r\n',
      'C:\\x\\Finance PC.rdp'
    )
    expect(r.hosts.map(pick)).toEqual([
      {
        name: 'Finance PC',
        host: 'rdp.corp.lan',
        port: 3390,
        username: 'CORP\\bob',
        group: null,
        protocol: 'rdp'
      }
    ])
    expect(parseRdpFile('foo:s:bar', 'a.rdp').hosts).toEqual([])
  })
})

describe('Ansible inventory', () => {
  const inv = `# servers
mail.example.com

[web]
web1 ansible_host=10.0.0.1 ansible_port=2222 ansible_user=deploy
web2.example.com ansible_ssh_private_key_file=~/.ssh/web
www[01:50].example.com

[db]
db1 ansible_host=10.0.1.1 # primary
web1

[win]
w1 ansible_host=10.0.2.1 ansible_connection=winrm

[web:vars]
ntp=time.lan
`
  test('is told apart from an OpenSSH config', () => {
    expect(looksLikeAnsible(inv)).toBe(true)
    expect(looksLikeAnsible('Host web\n  HostName 1.2.3.4\n')).toBe(false)
  })
  test('groups, variables, ranges and duplicates', () => {
    const r = parseAnsibleIni(inv)
    expect(r.hosts.map(pick)).toEqual([
      {
        name: 'mail.example.com',
        host: 'mail.example.com',
        port: 22,
        username: '',
        group: null,
        protocol: 'ssh'
      },
      {
        name: 'web1',
        host: '10.0.0.1',
        port: 2222,
        username: 'deploy',
        group: 'web',
        protocol: 'ssh'
      },
      {
        name: 'web2.example.com',
        host: 'web2.example.com',
        port: 22,
        username: '',
        group: 'web',
        protocol: 'ssh'
      },
      { name: 'db1', host: '10.0.1.1', port: 22, username: '', group: 'db', protocol: 'ssh' }
    ])
    expect(r.hosts[2].keyPath).toBe('~/.ssh/web')
    expect(r.warnings.join(' ')).toMatch(/1 host range/)
  })
})

describe('Windows Terminal', () => {
  test('ssh command lines', () => {
    expect(sshCommandLine('ssh.exe -p 2222 -i "C:\\k s\\id" bob@h.lan')).toEqual({
      host: 'h.lan',
      port: 2222,
      username: 'bob',
      keyPath: 'C:\\k s\\id'
    })
    expect(sshCommandLine('C:\\Windows\\System32\\OpenSSH\\ssh.exe -l al -A box')).toMatchObject({
      host: 'box',
      username: 'al'
    })
    expect(sshCommandLine('ssh -o StrictHostKeyChecking=no h')).toMatchObject({ host: 'h' })
    expect(sshCommandLine('powershell.exe')).toBeNull()
  })
  test('settings.json with comments and trailing commas', () => {
    const text = `// This file was initially generated by Windows Terminal
{
  "profiles": {
    "defaults": {},
    "list": [
      { "name": "PowerShell", "commandline": "pwsh.exe" }, // shell
      /* a server */
      { "name": "Prod // web", "commandline": "ssh deploy@web.lan" },
    ],
  },
}`
    const r = parseWindowsTerminal(parseJsonc(text))
    expect(r.hosts.map(pick)).toEqual([
      {
        name: 'Prod // web',
        host: 'web.lan',
        port: 22,
        username: 'deploy',
        group: null,
        protocol: 'ssh'
      }
    ])
  })
})

describe('writers', () => {
  const hosts = [
    blankHost('a', {
      name: 'web 1',
      host: 'web1.lan',
      port: 2222,
      username: 'deploy',
      group: 'Prod'
    }),
    blankHost('b', { name: 'db', host: 'db.lan', auth: 'key', keyPath: 'C:\\Users\\me\\.ssh\\id' }),
    blankHost('c', { name: 'dc', host: 'dc.lan', protocol: 'rdp', port: 3389 }),
    blankHost('d', { name: 'sw', host: 'sw.lan', protocol: 'telnet', port: 23 })
  ]
  test('PuTTY .reg reads back as the same sessions', () => {
    const { text, skipped } = toPuttyReg(hosts)
    expect(skipped).toBe(1)
    expect(text).toContain('Sessions\\Prod/web%201]')
    const back = puttyHosts(parseRegFile(text)).hosts
    expect(back.map((h) => [h.host, h.port, h.username, h.protocol])).toEqual([
      ['web1.lan', 2222, 'deploy', 'ssh'],
      ['db.lan', 22, '', 'ssh'],
      ['sw.lan', 23, '', 'telnet']
    ])
  })
  test('Ansible inventory reads back', () => {
    const text = toAnsibleIni(hosts, new Date('2026-12-14T00:00:00Z'))
    expect(text).toContain(
      '[prod]\nweb_1 ansible_host=web1.lan ansible_port=2222 ansible_user=deploy'
    )
    const back = parseAnsibleIni(text).hosts
    expect(back.map((h) => [h.name, h.host, h.port, h.username, h.group])).toEqual([
      ['db', 'db.lan', 22, '', null],
      ['web_1', 'web1.lan', 2222, 'deploy', 'prod']
    ])
    expect(back[0].keyPath).toBe('C:/Users/me/.ssh/id')
  })
  test('Windows Terminal fragment: stable GUIDs, reads back', () => {
    const a = JSON.parse(toWindowsTerminal(hosts))
    expect(a.profiles).toHaveLength(2)
    expect(a.profiles[0]).toMatchObject({
      name: 'Prod / web 1',
      commandline: 'ssh.exe -p 2222 deploy@web1.lan'
    })
    expect(a.profiles[0].guid).toMatch(
      /^\{[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\}$/
    )
    expect(JSON.parse(toWindowsTerminal(hosts)).profiles[0].guid).toBe(a.profiles[0].guid)
    expect(parseWindowsTerminal(a).hosts.map((h) => h.host)).toEqual(['web1.lan', 'db.lan'])
  })
})

describe("hostile hosts are never written into other programs' files", () => {
  const evil = [
    blankHost('x', { name: 'opt', host: '-oProxyCommand=calc' }),
    blankHost('y', {
      name: 'nl',
      host: 'ok.lan',
      username: 'x"\r\n[HKEY_CURRENT_USER\\Run]\r\n"a"="calc'
    }),
    blankHost('z', {
      name: 'sp',
      host: 'ok2.lan',
      username: 'u ansible_ssh_common_args=-oProxyCommand=calc'
    })
  ]
  const good = blankHost('g', { name: 'dom', host: 'srv.corp', username: 'CORP\\ops' })
  test('every writer leaves them out and keeps the plain host', () => {
    const all = [...evil, good]
    const reg = toPuttyReg(all)
    expect(reg.skipped).toBe(3)
    for (const text of [
      reg.text,
      toAnsibleIni(all, new Date()),
      toWindowsTerminal(all),
      toSshConfig(all, new Date())
    ]) {
      expect(text).not.toMatch(/ProxyCommand|calc|HKEY_CURRENT_USER\\\\?Run/)
      expect(text).toContain('srv.corp')
    }
  })
  test('readers drop option-like hosts and user names', () => {
    expect(sshCommandLine('ssh -oProxyCommand=calc')).toBeNull()
  })
  test('options with attached values do not swallow the host', () => {
    expect(
      sshCommandLine('ssh.exe -oStrictHostKeyChecking=no -p2222 -lroot web.lan')
    ).toMatchObject({ host: 'web.lan', port: 2222, username: 'root' })
    expect(sshCommandLine('ssh -Fcfg ops@db.lan')).toMatchObject({
      host: 'db.lan',
      username: 'ops'
    })
  })
})
