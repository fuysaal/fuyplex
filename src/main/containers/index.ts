import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import type {
  ContainerLists,
  ContainerTarget,
  DockerContainer,
  KubePod
} from '../../shared/containers'
import { pathDirs } from '../programPath'
import type { Session } from '../sessions/types'

/** Runs a CLI without a shell; resolves with its output or the error text. */
export type Exec = (
  file: string,
  args: string[],
  timeoutMs: number
) => Promise<{ ok: boolean; stdout: string; stderr: string }>

export const realExec: Exec = (file, args, timeoutMs) =>
  new Promise((resolve) => {
    execFile(
      file,
      args,
      { windowsHide: true, timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 },
      (err, stdout, stderr) =>
        resolve({ ok: !err, stdout: String(stdout), stderr: String(stderr || err?.message || '') })
    )
  })

export interface Tools {
  docker: { file: string; engine: 'docker' | 'podman' } | null
  kubectl: string | null
}

/** On PATH (with Windows' .exe), else the folders installers use. */
export function findTools(
  env: Record<string, string | undefined> = process.env,
  exists: (p: string) => boolean = fs.existsSync
): Tools {
  const win = process.platform === 'win32'
  const exe = (n: string): string => (win ? `${n}.exe` : n)
  const dirs = pathDirs(env, win)
  const pf = env.ProgramW6432 ?? env.ProgramFiles ?? 'C:\\Program Files'
  const extra = win
    ? [
        path.join(pf, 'Docker', 'Docker', 'resources', 'bin'),
        // Docker Desktop installed for this user only.
        ...(env.LOCALAPPDATA
          ? [path.join(env.LOCALAPPDATA, 'Programs', 'DockerDesktop', 'resources', 'bin')]
          : []),
        path.join(pf, 'RedHat', 'Podman'),
        ...(env.LOCALAPPDATA ? [path.join(env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links')] : []),
        ...(env.USERPROFILE ? [path.join(env.USERPROFILE, '.rd', 'bin')] : [])
      ]
    : ['/usr/local/bin', '/opt/homebrew/bin', '/usr/bin']
  const find = (n: string): string | null => {
    for (const d of [...dirs, ...extra]) {
      const p = path.join(d, exe(n))
      if (exists(p)) return p
    }
    return null
  }
  const docker = find('docker')
  const podman = docker ? null : find('podman')
  return {
    docker: docker
      ? { file: docker, engine: 'docker' }
      : podman
        ? { file: podman, engine: 'podman' }
        : null,
    kubectl: find('kubectl')
  }
}

const firstLine = (s: string): string =>
  s
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l !== '') ?? ''

/** A short reason for the list being empty, from the CLI's error output. */
export function explain(engine: string, stderr: string): string {
  const s = stderr.toLowerCase()
  if (
    /cannot connect to the docker daemon|failed to connect to the docker api|error during connect|pipe.*docker_engine|is the docker daemon running/.test(
      s
    )
  )
    return 'Docker is not running: start Docker Desktop.'
  if (/podman.*(machine|connection)|unable to connect to podman/.test(s))
    return 'Podman is not running: podman machine start.'
  if (
    /current-context is not set|no configuration has been provided|context .* does not exist/.test(
      s
    )
  )
    return 'kubectl has no cluster set up (no kubeconfig context).'
  if (
    /unable to connect to the server|connection refused|i\/o timeout|no such host|deadline exceeded/.test(
      s
    )
  )
    return 'The Kubernetes cluster does not answer.'
  if (/forbidden|unauthorized|must be logged in/.test(s))
    return 'The cluster refused: log in again (your kubeconfig credentials expired or lack rights).'
  if (/etimedout|timed out|killed/.test(s)) return `${engine} did not answer in time.`
  return `${engine}: ${firstLine(stderr).slice(0, 200) || 'failed'}`
}

/** `docker ps --format "{{json .}}"`: one JSON object per line. */
export function parseDockerPs(out: string): DockerContainer[] {
  const list: DockerContainer[] = []
  for (const line of out.split(/\r?\n/)) {
    if (!line.trim()) continue
    try {
      const j = JSON.parse(line) as Record<string, unknown>
      const id = String(j.ID ?? j.Id ?? '').toLowerCase()
      const names = j.Names
      const name = (Array.isArray(names) ? String(names[0] ?? '') : String(names ?? ''))
        .split(',')[0]
        .replace(/^\//, '')
      if (!/^[0-9a-f]{12,64}$/.test(id) || !name) continue
      list.push({
        id,
        name,
        image: String(j.Image ?? ''),
        status: String(j.Status ?? j.State ?? '')
      })
    } catch {
      /* a warning line between the objects */
    }
  }
  return list
}

/** `kubectl get pods -o json`: running pods with their containers. */
export function parsePods(out: string): KubePod[] {
  let j: { items?: unknown[] }
  try {
    j = JSON.parse(out) as { items?: unknown[] }
  } catch {
    return []
  }
  const pods: KubePod[] = []
  for (const it of j.items ?? []) {
    const p = it as {
      metadata?: { name?: string; namespace?: string }
      spec?: { containers?: Array<{ name?: string }> }
      status?: { phase?: string }
    }
    const name = p.metadata?.name
    const namespace = p.metadata?.namespace ?? 'default'
    if (!name) continue
    pods.push({
      name,
      namespace,
      containers: (p.spec?.containers ?? []).map((c) => c.name ?? '').filter(Boolean),
      phase: p.status?.phase ?? ''
    })
  }
  return pods
    .filter((p) => p.phase === 'Running')
    .sort((a, b) => a.namespace.localeCompare(b.namespace) || a.name.localeCompare(b.name))
}

const LIST_TIMEOUT = 15_000

/** What runs now: Docker/Podman containers and the pods of one kube context. */
export async function listContainers(
  tools: Tools,
  exec: Exec,
  wantedContext: string | null
): Promise<ContainerLists> {
  const docker = (async (): Promise<ContainerLists['docker']> => {
    if (!tools.docker) return { installed: false, error: null, items: [], engine: 'docker' }
    const r = await exec(tools.docker.file, ['ps', '--format', '{{json .}}'], LIST_TIMEOUT)
    const engine = tools.docker.engine
    return r.ok
      ? { installed: true, error: null, items: parseDockerPs(r.stdout), engine }
      : {
          installed: true,
          error: explain(engine === 'docker' ? 'Docker' : 'Podman', r.stderr),
          items: [],
          engine
        }
  })()
  const k8s = (async (): Promise<ContainerLists['k8s']> => {
    const none = { installed: false, error: null, items: [], contexts: [], context: null }
    if (!tools.kubectl) return none
    const ctx = await exec(tools.kubectl, ['config', 'get-contexts', '-o', 'name'], LIST_TIMEOUT)
    const contexts = ctx.ok
      ? ctx.stdout
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean)
      : []
    if (contexts.length === 0)
      return {
        ...none,
        installed: true,
        error: explain('kubectl', ctx.stderr || 'no configuration has been provided')
      }
    let context = wantedContext && contexts.includes(wantedContext) ? wantedContext : null
    if (!context) {
      const cur = await exec(tools.kubectl, ['config', 'current-context'], LIST_TIMEOUT)
      const c = cur.ok ? cur.stdout.trim() : ''
      context = contexts.includes(c) ? c : contexts[0]
    }
    const r = await exec(
      tools.kubectl,
      [
        '--context',
        context,
        'get',
        'pods',
        '--all-namespaces',
        '-o',
        'json',
        '--request-timeout=12s'
      ],
      LIST_TIMEOUT
    )
    return r.ok
      ? { installed: true, error: null, items: parsePods(r.stdout), contexts, context }
      : { installed: true, error: explain('kubectl', r.stderr), items: [], contexts, context }
  })()
  return { docker: await docker, k8s: await k8s }
}

/** bash when the image has it, else sh: the same line works in Alpine and Debian images. */
export const INNER_SHELL = 'if command -v bash >/dev/null 2>&1; then exec bash; else exec sh; fi'

/** The same in the folder given as $1; one that is gone leaves the container's own. */
export const INNER_SHELL_IN = `cd "$1" 2>/dev/null; ${INNER_SHELL}`

/** Variable that marks the processes of one container terminal. */
export const CONTAINER_MARK = 'FUYPLEX_TERM'

/**
 * Prints the folder of the shell marked with $1. That is the marked process started from
 * outside the container (parent 0); where the container shares the host's process list, the
 * one whose parent is not marked. A background process the shell left behind is marked too,
 * but its parent is 1. Needs /proc, so Linux containers only.
 */
export const INNER_CWD = [
  `m="${CONTAINER_MARK}=$1"; f=`,
  'for d in $(grep -l -- "$m" /proc/[0-9]*/environ 2>/dev/null); do d=${d%/environ}',
  'p=$(sed -n "s/^PPid:[^0-9]*//p" "$d/status" 2>/dev/null)',
  'case "$p" in 0) f=$d; break;; ""|1) continue;; esac',
  '[ -n "$f" ] || grep -q -- "$m" "/proc/$p/environ" 2>/dev/null || f=$d; done',
  '[ -n "$f" ] && readlink "$f/cwd"'
].join('\n')

const CWD_TIMEOUT = 3000

/** A folder in a container. It is passed as an argument of its own, so quotes are fine. */
const isInnerDir = (p: unknown): p is string =>
  // eslint-disable-next-line no-control-regex
  typeof p === 'string' && /^\/[^\x00-\x1f\x7f]*$/.test(p) && p.length <= 4096

/** Folder of the shell started with `mark` in the target, null when it cannot be told. */
export async function containerCwd(
  t: ContainerTarget,
  tools: Tools,
  mark: string,
  exec: Exec
): Promise<string | null> {
  const inner = ['sh', '-c', INNER_CWD, 'sh', mark]
  const cmd =
    t.kind === 'docker'
      ? tools.docker && { file: tools.docker.file, args: ['exec', t.id, ...inner] }
      : tools.kubectl && { file: tools.kubectl, args: [...podArgs(t, []), ...inner] }
  if (!cmd) return null
  const r = await exec(cmd.file, cmd.args, CWD_TIMEOUT)
  const dir = r.stdout.replace(/\r?\n$/, '')
  return r.ok && isInnerDir(dir) ? dir : null
}

/** kubectl's arguments up to the command that runs in the pod. */
const podArgs = (t: Extract<ContainerTarget, { kind: 'k8s' }>, options: string[]): string[] => [
  '--context',
  t.context,
  'exec',
  ...options,
  '-n',
  t.namespace,
  t.pod,
  ...(t.container ? ['-c', t.container] : []),
  '--'
]

/**
 * The program and arguments that open a shell in the target (no shell in between).
 * `mark` lets containerCwd find it again; `startIn` is a folder in the container.
 */
export function execCommand(
  t: ContainerTarget,
  tools: Tools,
  o: { mark?: string; startIn?: string } = {}
): { file: string; args: string[] } {
  const env = ['TERM=xterm-256color', ...(o.mark ? [`${CONTAINER_MARK}=${o.mark}`] : [])]
  const shell = isInnerDir(o.startIn)
    ? ['sh', '-c', INNER_SHELL_IN, 'sh', o.startIn]
    : ['sh', '-c', INNER_SHELL]
  if (t.kind === 'docker') {
    if (!tools.docker) throw new Error('NOT_INSTALLED')
    return {
      file: tools.docker.file,
      args: ['exec', '-it', ...env.flatMap((v) => ['-e', v]), t.id, ...shell]
    }
  }
  if (!tools.kubectl) throw new Error('NOT_INSTALLED')
  return { file: tools.kubectl, args: [...podArgs(t, ['-it']), 'env', ...env, ...shell] }
}

/** A terminal running one program (the container CLI) in a pseudo console. */
export function createProgramSession(opts: {
  file: string
  args: string[]
  cols: number
  rows: number
  pty: typeof import('node-pty')
  cwd: string
}): Session {
  const pty = opts.pty.spawn(opts.file, opts.args, {
    name: 'xterm-256color',
    cols: opts.cols,
    rows: opts.rows,
    cwd: opts.cwd,
    env: { ...process.env, TERM: 'xterm-256color' } as Record<string, string>
  })
  const safe = (f: () => void): void => {
    try {
      f()
    } catch {
      /* already gone */
    }
  }
  return {
    write: (d) => safe(() => pty.write(d)),
    resize: (c, r) => safe(() => pty.resize(c, r)),
    close: () => safe(() => pty.kill()),
    pause: () => safe(() => pty.pause()),
    resume: () => safe(() => pty.resume()),
    onData: (cb) => {
      pty.onData(cb)
    },
    onExit: (cb) => {
      pty.onExit((e) => cb(e.exitCode))
    }
  }
}
