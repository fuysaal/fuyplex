import { describe, expect, test } from 'vitest'
import {
  CloudError,
  cloudArgs,
  cloudError,
  findCloudCli,
  isCloudRequest,
  parseAws,
  parseAzure,
  parseDigitalOcean,
  parseGcp,
  parseHetzner,
  readCloud,
  type CloudExec
} from '../../src/main/backup/cloud'
import { extractErrorCode } from '../../src/shared/ipc'

type Row = [string, string, string, number, string, string | null, string]
const rows = (f: {
  hosts: Array<{
    name: string
    host: string
    protocol: string
    port: number
    username: string
    group: string | null
    auth: string
  }>
}): Row[] => f.hosts.map((h) => [h.name, h.host, h.protocol, h.port, h.username, h.group, h.auth])

const AWS = JSON.stringify({
  Reservations: [
    {
      Instances: [
        {
          InstanceId: 'i-0abc',
          KeyName: 'prod-key',
          PublicIpAddress: '3.120.1.2',
          PrivateIpAddress: '10.0.1.5',
          Placement: { AvailabilityZone: 'eu-central-1a' },
          Tags: [{ Key: 'Name', Value: 'web-1' }]
        },
        {
          InstanceId: 'i-0def',
          PrivateIpAddress: '10.0.1.6',
          Placement: { AvailabilityZone: 'eu-central-1b' }
        },
        {
          InstanceId: 'i-0win',
          Platform: 'windows',
          PublicIpAddress: '3.120.1.9',
          Tags: [{ Key: 'Name', Value: 'dc' }]
        },
        { InstanceId: 'i-0none' }
      ]
    }
  ]
})

describe('cloud readers', () => {
  test('AWS: name tag, public first, Windows as RDP, key pairs from ~/.ssh', () => {
    const f = parseAws(AWS, (k) => (k === 'prod-key' ? 'C:\\Users\\me\\.ssh\\prod-key.pem' : null))
    expect(rows(f)).toEqual([
      ['web-1', '3.120.1.2', 'ssh', 22, '', 'AWS eu-central-1', 'key'],
      ['i-0def', '10.0.1.6', 'ssh', 22, '', 'AWS eu-central-1', 'password'],
      ['dc', '3.120.1.9', 'rdp', 3389, '', 'AWS EC2', 'interactive']
    ])
    expect(f.hosts[0].keyPath).toBe('C:\\Users\\me\\.ssh\\prod-key.pem')
    expect(f.warnings.join(' ')).toMatch(/without an IP/)
    expect(f.warnings.join(' ')).toMatch(/private address only/)
    expect(f.warnings.join(' ')).toMatch(/login user/)
  })
  test('Azure: admin user, OS type, stopped VMs skipped', () => {
    const f = parseAzure(
      JSON.stringify([
        {
          name: 'app',
          resourceGroup: 'rg-prod',
          powerState: 'VM running',
          publicIps: '20.1.2.3',
          privateIps: '10.1.0.4',
          osProfile: { adminUsername: 'azureuser' },
          storageProfile: { osDisk: { osType: 'Linux' } }
        },
        {
          name: 'win',
          resourceGroup: 'rg-prod',
          powerState: 'VM running',
          publicIps: '',
          privateIps: '10.1.0.5,10.1.0.6',
          osProfile: { adminUsername: 'admin1' },
          storageProfile: { osDisk: { osType: 'Windows' } }
        },
        { name: 'old', powerState: 'VM deallocated', publicIps: '20.1.2.9' }
      ])
    )
    expect(rows(f)).toEqual([
      ['app', '20.1.2.3', 'ssh', 22, 'azureuser', 'Azure rg-prod', 'password'],
      ['win', '10.1.0.5', 'rdp', 3389, 'admin1', 'Azure rg-prod', 'interactive']
    ])
    expect(f.warnings.join(' ')).toMatch(/1 stopped VM/)
  })
  test('Google Cloud: NAT address, zone to region, Windows by licence', () => {
    const f = parseGcp(
      JSON.stringify([
        {
          name: 'api',
          status: 'RUNNING',
          zone: 'https://www.googleapis.com/compute/v1/projects/p/zones/europe-west1-b',
          networkInterfaces: [{ networkIP: '10.132.0.2', accessConfigs: [{ natIP: '34.76.1.1' }] }]
        },
        {
          name: 'w',
          status: 'RUNNING',
          zone: 'zones/us-east1-c',
          networkInterfaces: [{ networkIP: '10.0.0.3' }],
          disks: [{ licenses: ['https://.../licenses/windows-server-2022-dc'] }]
        },
        { name: 'stopped', status: 'TERMINATED' }
      ])
    )
    expect(rows(f)).toEqual([
      ['api', '34.76.1.1', 'ssh', 22, '', 'GCP europe-west1', 'password'],
      ['w', '10.0.0.3', 'rdp', 3389, '', 'GCP us-east1', 'interactive']
    ])
  })
  test('DigitalOcean and Hetzner log in as root', () => {
    const d = parseDigitalOcean(
      JSON.stringify([
        {
          name: 'd1',
          status: 'active',
          region: { slug: 'fra1' },
          networks: {
            v4: [
              { ip_address: '10.114.0.2', type: 'private' },
              { ip_address: '164.90.1.1', type: 'public' }
            ]
          }
        },
        { name: 'off', status: 'off', networks: { v4: [] } }
      ])
    )
    expect(rows(d)).toEqual([
      ['d1', '164.90.1.1', 'ssh', 22, 'root', 'DigitalOcean fra1', 'password']
    ])
    const h = parseHetzner(
      JSON.stringify([
        {
          name: 'h1',
          status: 'running',
          public_net: { ipv4: { ip: '49.12.1.1' } },
          private_net: [],
          datacenter: { location: { name: 'nbg1' } }
        }
      ])
    )
    expect(rows(h)).toEqual([['h1', '49.12.1.1', 'ssh', 22, 'root', 'Hetzner nbg1', 'password']])
  })
  test('garbage and hostile values are dropped', () => {
    expect(parseAzure('not json').hosts).toEqual([])
    expect(
      parseHetzner(
        JSON.stringify([{ name: 'x', public_net: { ipv4: { ip: '1.2.3.4; rm -rf /' } } }])
      ).hosts
    ).toEqual([])
  })
})

describe('running the CLIs', () => {
  test('arguments per provider; tokens only', () => {
    expect(cloudArgs({ provider: 'aws', region: 'eu-west-1', profile: 'prod' })).toEqual([
      'ec2',
      'describe-instances',
      '--output',
      'json',
      '--filters',
      'Name=instance-state-name,Values=running',
      '--region',
      'eu-west-1',
      '--profile',
      'prod'
    ])
    expect(cloudArgs({ provider: 'gcp', profile: 'my-proj' })).toContain('--project=my-proj')
    expect(isCloudRequest({ provider: 'aws', region: 'eu-west-1' })).toBe(true)
    expect(isCloudRequest({ provider: 'aws', region: '--endpoint-url=http://evil' })).toBe(false)
    expect(isCloudRequest({ provider: 'aws', profile: 'a b' })).toBe(false)
    expect(isCloudRequest({ provider: 'ibm' })).toBe(false)
  })
  test('not installed, not signed in, and a working read', async () => {
    const none = readCloud(
      { provider: 'aws' },
      {
        find: () => null,
        exec: async () => ({ ok: true, stdout: '', stderr: '' }),
        keyIn: () => null
      }
    )
    await expect(none).rejects.toThrow(/winget install Amazon.AWSCLI/)
    await expect(none).rejects.toBeInstanceOf(CloudError)
    const cli = { file: 'aws.exe', prefix: [] }
    const fail: CloudExec = async () => ({
      ok: false,
      stdout: '',
      stderr:
        'Unable to locate credentials. You can configure credentials by running "aws configure".'
    })
    await expect(
      readCloud({ provider: 'aws' }, { find: () => cli, exec: fail, keyIn: () => null })
    ).rejects.toThrow(/Run aws configure/)
    const ok: CloudExec = async () => ({ ok: true, stdout: AWS, stderr: '' })
    const f = await readCloud({ provider: 'aws' }, { find: () => cli, exec: ok, keyIn: () => null })
    expect(f.hosts).toHaveLength(3)
    expect(cloudError('azure', "Please run 'az login' to setup account.")).toMatch(/Run az login/)
  })
  test('finds the Azure CLI by its own Python, and .cmd tools through cmd.exe', () => {
    if (process.platform !== 'win32') return
    const az = findCloudCli(
      'azure',
      { ProgramW6432: 'C:\\PF', PATH: '' },
      (p) => p === 'C:\\PF\\Microsoft SDKs\\Azure\\CLI2\\python.exe'
    )
    expect(az).toEqual({
      file: 'C:\\PF\\Microsoft SDKs\\Azure\\CLI2\\python.exe',
      prefix: ['-IBm', 'azure.cli']
    })
    const g = findCloudCli(
      'gcp',
      { PATH: 'C:\\g\\bin', SystemRoot: 'C:\\Windows' },
      (p) => p === 'C:\\g\\bin\\gcloud.cmd'
    )
    expect(g).toEqual({
      file: 'C:\\Windows\\System32\\cmd.exe',
      prefix: ['/d', '/s', '/c', '"C:\\g\\bin\\gcloud.cmd"'],
      verbatim: true
    })
  })
  test('the plain-worded error survives the IPC wrapper', () => {
    expect(
      extractErrorCode(
        "Error invoking remote method 'backup:read': Error: CLOUD:AWS: not signed in."
      )
    ).toBe('CLOUD:AWS: not signed in.')
  })
})

test.skipIf(process.platform !== 'win32')(
  'a real .cmd tool runs through cmd.exe with its arguments intact',
  async () => {
    const fs = await import('node:fs')
    const os = await import('node:os')
    const path = await import('node:path')
    const { realCloudExec } = await import('../../src/main/backup/cloud')
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex cloud '))
    try {
      // Prints its arguments, then a Hetzner answer.
      fs.writeFileSync(
        path.join(dir, 'hcloud.cmd'),
        '@echo off\r\necho ARGS %*>&2\r\necho [{"name":"h1","status":"running","public_net":{"ipv4":{"ip":"49.12.1.1"}}}]\r\n'
      )
      const cli = findCloudCli(
        'hetzner',
        { PATH: dir, SystemRoot: process.env.SystemRoot },
        fs.existsSync
      )!
      const r = await realCloudExec(cli, ['server', 'list', '--output', 'json'], 20000)
      expect(r.ok).toBe(true)
      expect(r.stderr.trim()).toBe('ARGS server list --output json')
      expect(parseHetzner(r.stdout).hosts[0].host).toBe('49.12.1.1')
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }
)
