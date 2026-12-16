/**
 * Hosts from a cloud account's running servers, read with the provider's own CLI (its
 * sign-in, its credentials; Fuyplex keeps none): AWS EC2, Azure VMs, Google Compute
 * Engine, DigitalOcean droplets and Hetzner Cloud servers.
 */
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import type { CloudProvider, CloudRequest } from '../../shared/backup'
import type { Foreign } from './foreign'
import { blankHost, type PortableHost } from './portable'

export const CLOUD_LABELS: Record<CloudProvider, string> = {
  aws: 'AWS',
  azure: 'Azure',
  gcp: 'Google Cloud',
  digitalocean: 'DigitalOcean',
  hetzner: 'Hetzner Cloud'
}

/** A region or profile name: plain tokens only (they become CLI arguments). */
export const isCloudToken = (v: unknown): v is string =>
  typeof v === 'string' && /^[A-Za-z0-9][\w.-]{0,63}$/.test(v)

export function isCloudRequest(v: unknown): v is CloudRequest {
  if (typeof v !== 'object' || v === null) return false
  const r = v as Record<string, unknown>
  return (
    typeof r.provider === 'string' &&
    Object.hasOwn(CLOUD_LABELS, r.provider as string) &&
    (r.region === undefined || r.region === null || r.region === '' || isCloudToken(r.region)) &&
    (r.profile === undefined || r.profile === null || r.profile === '' || isCloudToken(r.profile))
  )
}

/* ---------------- running the CLI ---------------- */

export interface CloudCli {
  file: string
  /** Arguments before the provider's own (a bundled Python, or cmd.exe for a .cmd). */
  prefix: string[]
  /** cmd.exe gets its command line as written (every part is a checked token). */
  verbatim?: boolean
}

export type CloudExec = (
  cli: CloudCli,
  args: string[],
  timeoutMs: number
) => Promise<{ ok: boolean; stdout: string; stderr: string }>

export const realCloudExec: CloudExec = (cli, args, timeoutMs) =>
  new Promise((resolve) => {
    const all = cli.verbatim
      ? [...cli.prefix.slice(0, -1), `"${[cli.prefix.at(-1), ...args].join(' ')}"`]
      : [...cli.prefix, ...args]
    execFile(
      cli.file,
      all,
      {
        windowsHide: true,
        windowsVerbatimArguments: cli.verbatim === true,
        timeout: timeoutMs,
        maxBuffer: 64 * 1024 * 1024
      },
      (err, stdout, stderr) =>
        resolve({ ok: !err, stdout: String(stdout), stderr: String(stderr || err?.message || '') })
    )
  })

const CLI_NAMES: Record<CloudProvider, string> = {
  aws: 'aws',
  azure: 'az',
  gcp: 'gcloud',
  digitalocean: 'doctl',
  hetzner: 'hcloud'
}

/** The provider's CLI on this PC, or null. */
export function findCloudCli(
  provider: CloudProvider,
  env: Record<string, string | undefined> = process.env,
  exists: (p: string) => boolean = fs.existsSync
): CloudCli | null {
  const win = process.platform === 'win32'
  const name = CLI_NAMES[provider]
  const pf = env.ProgramW6432 ?? env.ProgramFiles ?? 'C:\\Program Files'
  const pf86 = env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)'
  const local = env.LOCALAPPDATA ?? ''
  const cmdExe = path.join(env.SystemRoot ?? 'C:\\Windows', 'System32', 'cmd.exe')
  // Azure CLI: its own Python runs the module (az.cmd does the same).
  if (provider === 'azure' && win) {
    for (const root of [pf, pf86]) {
      const py = path.join(root, 'Microsoft SDKs', 'Azure', 'CLI2', 'python.exe')
      if (exists(py)) return { file: py, prefix: ['-IBm', 'azure.cli'] }
    }
  }
  const dirs = [
    ...(env.PATH ?? env.Path ?? '').split(path.delimiter).filter(Boolean),
    ...(win
      ? [
          path.join(pf, 'Amazon', 'AWSCLIV2'),
          path.join(local, 'Google', 'Cloud SDK', 'google-cloud-sdk', 'bin'),
          path.join(pf86, 'Google', 'Cloud SDK', 'google-cloud-sdk', 'bin'),
          path.join(local, 'Microsoft', 'WinGet', 'Links')
        ]
      : ['/usr/local/bin', '/opt/homebrew/bin', '/usr/bin', '/snap/bin'])
  ]
  for (const d of dirs) {
    if (!win) {
      const p = path.join(d, name)
      if (exists(p)) return { file: p, prefix: [] }
      continue
    }
    const exe = path.join(d, `${name}.exe`)
    if (exists(exe)) return { file: exe, prefix: [] }
    const cmd = path.join(d, `${name}.cmd`)
    if (exists(cmd)) return { file: cmdExe, prefix: ['/d', '/s', '/c', `"${cmd}"`], verbatim: true }
  }
  return null
}

const ARGS: Record<CloudProvider, (r: CloudRequest) => string[]> = {
  aws: (r) => [
    'ec2',
    'describe-instances',
    '--output',
    'json',
    '--filters',
    'Name=instance-state-name,Values=running',
    ...(r.region ? ['--region', r.region] : []),
    ...(r.profile ? ['--profile', r.profile] : [])
  ],
  azure: (r) => [
    'vm',
    'list',
    '--show-details',
    '--output',
    'json',
    ...(r.profile ? ['--subscription', r.profile] : [])
  ],
  gcp: (r) => [
    'compute',
    'instances',
    'list',
    '--format=json',
    ...(r.profile ? [`--project=${r.profile}`] : [])
  ],
  digitalocean: (r) => [
    'compute',
    'droplet',
    'list',
    '--output',
    'json',
    ...(r.profile ? ['--context', r.profile] : [])
  ],
  hetzner: () => ['server', 'list', '--output', 'json']
}

/** The arguments for a provider (exported for tests). */
export const cloudArgs = (r: CloudRequest): string[] => ARGS[r.provider](r)

const GET: Record<CloudProvider, string> = {
  aws: 'Install the AWS CLI (winget install Amazon.AWSCLI), then sign in once.',
  azure: 'Install the Azure CLI (winget install Microsoft.AzureCLI), then sign in once.',
  gcp: 'Install the Google Cloud CLI (winget install Google.CloudSDK), then sign in once.',
  digitalocean: 'Install doctl (winget install DigitalOcean.Doctl), then sign in once.',
  hetzner: 'Install hcloud (winget install HetznerCloud.CLI), then add a project once.'
}

const SIGN_IN: Record<CloudProvider, string> = {
  aws: 'aws configure (or aws sso login)',
  azure: 'az login',
  gcp: 'gcloud auth login',
  digitalocean: 'doctl auth init',
  hetzner: 'hcloud context create'
}

/** Why it failed, in plain words. */
export function cloudError(p: CloudProvider, stderr: string): string {
  const s = stderr.toLowerCase()
  const who = CLOUD_LABELS[p]
  if (
    /unable to locate credentials|az login|not logged in|please run.*login|auth login|no active account|unauthorized|authentication|expired|token/.test(
      s
    )
  )
    return `${who}: not signed in, or the sign-in expired. Run ${SIGN_IN[p]} in a terminal, then try again.`
  if (/you must specify a region|region.*not.*(set|found)|invalid.*region/.test(s))
    return `${who}: enter a region (or set a default one in the CLI).`
  if (/project.*(not set|required)|required property \[project\]/.test(s))
    return `${who}: enter the project id (or set a default one in the CLI).`
  if (/timed out|etimedout|killed/.test(s)) return `${who} did not answer in time.`
  const line =
    stderr
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l !== '') ?? 'failed'
  return `${who}: ${line.slice(0, 240)}`
}

/* ---------------- reading the answers ---------------- */

const okHost = (h: unknown): h is string =>
  typeof h === 'string' && h !== '' && h.length <= 255 && !/[\s"'`;|&<>]/.test(h)
const clip = (s: string, n = 100): string => (s.length > n ? s.slice(0, n) : s)

interface Server {
  ref: string
  name: string
  publicIp?: string | null
  privateIp?: string | null
  windows: boolean
  user?: string
  group: string
  keyPath?: string | null
}

/** Public address when there is one, else the private one (reachable over a VPN). */
function toHosts(list: Server[], kind: string, warnings: string[]): Foreign {
  const hosts: PortableHost[] = []
  let noIp = 0
  let privateOnly = 0
  for (const s of list) {
    const host = okHost(s.publicIp) ? s.publicIp : okHost(s.privateIp) ? s.privateIp : null
    if (!host) {
      noIp++
      continue
    }
    if (host === s.privateIp) privateOnly++
    hosts.push(
      blankHost(s.ref, {
        protocol: s.windows ? 'rdp' : 'ssh',
        name: clip(s.name || host),
        host,
        port: s.windows ? 3389 : 22,
        username: s.user && /^[\w.@\\-]{1,64}$/.test(s.user) ? s.user : '',
        group: clip(s.group),
        auth: s.windows ? 'interactive' : s.keyPath ? 'key' : 'password',
        keyPath: s.windows ? null : (s.keyPath ?? null)
      })
    )
  }
  if (noIp) warnings.push(`${noIp} server(s) without an IP address skipped`)
  if (privateOnly)
    warnings.push(
      `${privateOnly} server(s) have a private address only: reach them over a VPN or a jump host`
    )
  return { kind, hosts, warnings }
}

const parse = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}
const arr = (v: unknown): Record<string, unknown>[] =>
  Array.isArray(v)
    ? (v.filter((x) => typeof x === 'object' && x !== null) as Record<string, unknown>[])
    : []
const obj = (v: unknown): Record<string, unknown> =>
  typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {}
const str = (v: unknown): string => (typeof v === 'string' ? v : '')

/** `aws ec2 describe-instances`: a key pair named like a file in ~/.ssh is used. */
export function parseAws(text: string, keyIn: (name: string) => string | null): Foreign {
  const list: Server[] = []
  let n = 0
  for (const r of arr(obj(parse(text)).Reservations))
    for (const i of arr(r.Instances)) {
      const tags = arr(i.Tags)
      const name = str(tags.find((t) => t.Key === 'Name')?.Value) || str(i.InstanceId)
      const az = str(obj(i.Placement).AvailabilityZone)
      const windows = str(i.Platform).toLowerCase() === 'windows'
      list.push({
        ref: `aws-${++n}`,
        name,
        publicIp: str(i.PublicIpAddress) || null,
        privateIp: str(i.PrivateIpAddress) || null,
        windows,
        group: `AWS ${az.replace(/[a-z]$/, '') || 'EC2'}`,
        keyPath: str(i.KeyName) ? keyIn(str(i.KeyName)) : null
      })
    }
  const warnings = list.some((s) => !s.windows)
    ? ['AWS does not say the login user: set it per host (ec2-user, ubuntu, admin…)']
    : []
  return toHosts(list, 'AWS EC2', warnings)
}

/** `az vm list --show-details`: the admin user and Windows/Linux come along. */
export function parseAzure(text: string): Foreign {
  let n = 0
  let stopped = 0
  const list: Server[] = []
  for (const v of arr(parse(text))) {
    if (v.powerState !== undefined && !/running/i.test(str(v.powerState))) {
      stopped++
      continue
    }
    list.push({
      ref: `azure-${++n}`,
      name: str(v.name),
      publicIp: str(v.publicIps).split(',')[0]?.trim() || null,
      privateIp: str(v.privateIps).split(',')[0]?.trim() || null,
      windows: str(obj(obj(v.storageProfile).osDisk).osType).toLowerCase() === 'windows',
      user: str(obj(v.osProfile).adminUsername),
      group: `Azure ${str(v.resourceGroup) || str(v.location)}`.trim()
    })
  }
  return toHosts(list, 'Azure VMs', stopped ? [`${stopped} stopped VM(s) skipped`] : [])
}

/** `gcloud compute instances list`: running instances; Windows images by their licence. */
export function parseGcp(text: string): Foreign {
  let n = 0
  let stopped = 0
  const list: Server[] = []
  for (const v of arr(parse(text))) {
    if (v.status !== undefined && v.status !== 'RUNNING') {
      stopped++
      continue
    }
    const nic = arr(v.networkInterfaces)[0] ?? {}
    const nat = arr(nic.accessConfigs)
      .map((a) => str(a.natIP))
      .find(Boolean)
    const zone = str(v.zone).split('/').pop() ?? ''
    list.push({
      ref: `gcp-${++n}`,
      name: str(v.name),
      publicIp: nat || null,
      privateIp: str(nic.networkIP) || null,
      windows: arr(v.disks).some((d) =>
        (Array.isArray(d.licenses) ? d.licenses : []).some((l) => /windows/i.test(String(l)))
      ),
      group: `GCP ${zone.replace(/-[a-z]$/, '') || 'Compute'}`
    })
  }
  return toHosts(
    list,
    'Google Compute Engine',
    stopped ? [`${stopped} stopped instance(s) skipped`] : []
  )
}

/** `doctl compute droplet list`: droplets log in as root. */
export function parseDigitalOcean(text: string): Foreign {
  let n = 0
  let off = 0
  const list: Server[] = []
  for (const v of arr(parse(text))) {
    if (v.status !== undefined && v.status !== 'active') {
      off++
      continue
    }
    const v4 = arr(obj(v.networks).v4)
    list.push({
      ref: `do-${++n}`,
      name: str(v.name),
      publicIp: str(v4.find((x) => x.type === 'public')?.ip_address) || null,
      privateIp: str(v4.find((x) => x.type === 'private')?.ip_address) || null,
      windows: false,
      user: 'root',
      group: `DigitalOcean ${str(obj(v.region).slug)}`.trim()
    })
  }
  return toHosts(list, 'DigitalOcean', off ? [`${off} droplet(s) that are off skipped`] : [])
}

/** `hcloud server list`: servers log in as root. */
export function parseHetzner(text: string): Foreign {
  let n = 0
  let off = 0
  const list: Server[] = []
  for (const v of arr(parse(text))) {
    if (v.status !== undefined && v.status !== 'running') {
      off++
      continue
    }
    const pub = obj(v.public_net)
    list.push({
      ref: `hetzner-${++n}`,
      name: str(v.name),
      publicIp: str(obj(pub.ipv4).ip) || null,
      privateIp: str(arr(v.private_net)[0]?.ip) || null,
      windows: false,
      user: 'root',
      group: `Hetzner ${str(obj(obj(v.datacenter).location).name)}`.trim()
    })
  }
  return toHosts(list, 'Hetzner Cloud', off ? [`${off} server(s) that are off skipped`] : [])
}

/** Runs the provider's CLI and reads its servers; throws an Error with a plain message. */
export async function readCloud(
  r: CloudRequest,
  d: {
    find: (p: CloudProvider) => CloudCli | null
    exec: CloudExec
    keyIn: (name: string) => string | null
  }
): Promise<Foreign> {
  const cli = d.find(r.provider)
  if (!cli) throw new CloudError(`${CLOUD_LABELS[r.provider]} CLI not found. ${GET[r.provider]}`)
  const res = await d.exec(cli, cloudArgs(r), 120_000)
  if (!res.ok) throw new CloudError(cloudError(r.provider, res.stderr))
  switch (r.provider) {
    case 'aws':
      return parseAws(res.stdout, d.keyIn)
    case 'azure':
      return parseAzure(res.stdout)
    case 'gcp':
      return parseGcp(res.stdout)
    case 'digitalocean':
      return parseDigitalOcean(res.stdout)
    case 'hetzner':
      return parseHetzner(res.stdout)
  }
}

/** A failure whose message is meant for the user. */
export class CloudError extends Error {}
