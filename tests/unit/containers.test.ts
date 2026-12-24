import { describe, expect, test } from 'vitest'
import {
  INNER_CWD,
  INNER_SHELL,
  INNER_SHELL_IN,
  containerCwd,
  execCommand,
  explain,
  findTools,
  listContainers,
  parseDockerPs,
  parsePods,
  type Exec,
  type Tools
} from '../../src/main/containers'
import { containerTitle, isContainerTarget } from '../../src/shared/containers'

const ID = 'a1b2c3d4e5f6'
const tools: Tools = {
  docker: { file: 'C:\\d\\docker.exe', engine: 'docker' },
  kubectl: 'C:\\d\\kubectl.exe'
}

const PODS = JSON.stringify({
  items: [
    {
      metadata: { name: 'web-7d9f', namespace: 'prod' },
      spec: { containers: [{ name: 'app' }, { name: 'proxy' }] },
      status: { phase: 'Running' }
    },
    {
      metadata: { name: 'job-1', namespace: 'prod' },
      spec: { containers: [{ name: 'run' }] },
      status: { phase: 'Succeeded' }
    },
    {
      metadata: { name: 'dns', namespace: 'kube-system' },
      spec: { containers: [{ name: 'coredns' }] },
      status: { phase: 'Running' }
    }
  ]
})

describe('reading the CLIs', () => {
  test('docker ps JSON lines, with a warning line between', () => {
    const out = [
      JSON.stringify({ ID, Names: 'web', Image: 'nginx:1.27', Status: 'Up 2 hours' }),
      'WARNING: something',
      JSON.stringify({ ID: 'zz', Names: 'bad' }),
      JSON.stringify({ Id: 'ABCDEF123456', Names: ['/db'], Image: 'postgres', State: 'running' })
    ].join('\n')
    expect(parseDockerPs(out)).toEqual([
      { id: ID, name: 'web', image: 'nginx:1.27', status: 'Up 2 hours' },
      { id: 'abcdef123456', name: 'db', image: 'postgres', status: 'running' }
    ])
  })
  test('running pods only, sorted by namespace', () => {
    expect(
      parsePods(PODS).map((p) => `${p.namespace}/${p.name}:${p.containers.join('+')}`)
    ).toEqual(['kube-system/dns:coredns', 'prod/web-7d9f:app+proxy'])
    expect(parsePods('not json')).toEqual([])
  })
  test('errors in plain words', () => {
    expect(
      explain(
        'Docker',
        'failed to connect to the docker API at npipe:////./pipe/dockerDesktopLinuxEngine; check if the path is correct'
      )
    ).toMatch(/start Docker Desktop/)
    expect(explain('kubectl', 'Unable to connect to the server: dial tcp: i/o timeout')).toMatch(
      /does not answer/
    )
    expect(explain('kubectl', 'error: You must be logged in to the server (Unauthorized)')).toMatch(
      /log in again/
    )
    expect(explain('Docker', 'weird thing\nmore')).toBe('Docker: weird thing')
  })
})

describe('listing', () => {
  test('both engines, the current context, then a chosen one', async () => {
    const calls: string[][] = []
    const exec: Exec = async (_f, args) => {
      calls.push(args)
      if (args[0] === 'ps')
        return { ok: true, stdout: JSON.stringify({ ID, Names: 'web' }), stderr: '' }
      if (args[1] === 'get-contexts') return { ok: true, stdout: 'dev\nprod\n', stderr: '' }
      if (args[1] === 'current-context') return { ok: true, stdout: 'prod\n', stderr: '' }
      return { ok: true, stdout: PODS, stderr: '' }
    }
    const l = await listContainers(tools, exec, null)
    expect(l.docker).toMatchObject({ installed: true, error: null, engine: 'docker' })
    expect(l.docker.items).toHaveLength(1)
    expect(l.k8s).toMatchObject({
      installed: true,
      error: null,
      context: 'prod',
      contexts: ['dev', 'prod']
    })
    expect(l.k8s.items).toHaveLength(2)
    expect(calls.at(-1)?.slice(0, 2)).toEqual(['--context', 'prod'])
    const d = await listContainers(tools, exec, 'dev')
    expect(d.k8s.context).toBe('dev')
    // A context that is not in the kubeconfig is never passed on.
    expect((await listContainers(tools, exec, '--evil')).k8s.context).toBe('prod')
  })
  test('nothing installed, daemon down, no kubeconfig', async () => {
    const none = await listContainers(
      { docker: null, kubectl: null },
      async () => ({ ok: true, stdout: '', stderr: '' }),
      null
    )
    expect(none.docker.installed).toBe(false)
    expect(none.k8s.installed).toBe(false)
    const down = await listContainers(
      tools,
      async (_f, a) =>
        a[0] === 'ps'
          ? {
              ok: false,
              stdout: '',
              stderr: 'Cannot connect to the Docker daemon. Is the docker daemon running?'
            }
          : { ok: true, stdout: '', stderr: '' },
      null
    )
    expect(down.docker.error).toMatch(/not running/)
    expect(down.k8s.error).toMatch(/no cluster/)
  })
})

describe('opening a shell', () => {
  test('docker exec and kubectl exec as separate arguments', () => {
    expect(execCommand({ kind: 'docker', engine: 'docker', id: ID, name: 'web' }, tools)).toEqual({
      file: 'C:\\d\\docker.exe',
      args: ['exec', '-it', '-e', 'TERM=xterm-256color', ID, 'sh', '-c', INNER_SHELL]
    })
    expect(
      execCommand(
        {
          kind: 'k8s',
          context: 'arn:aws:eks:eu/x',
          namespace: 'prod',
          pod: 'web-7d9f',
          container: 'proxy'
        },
        tools
      ).args
    ).toEqual([
      '--context',
      'arn:aws:eks:eu/x',
      'exec',
      '-it',
      '-n',
      'prod',
      'web-7d9f',
      '-c',
      'proxy',
      '--',
      'env',
      'TERM=xterm-256color',
      'sh',
      '-c',
      INNER_SHELL
    ])
    expect(() =>
      execCommand(
        { kind: 'docker', engine: 'docker', id: ID, name: 'web' },
        { docker: null, kubectl: null }
      )
    ).toThrow('NOT_INSTALLED')
  })
  test('a split: marked, and in a folder of the container', () => {
    const web = { kind: 'docker', engine: 'docker', id: ID, name: 'web' } as const
    const pod = {
      kind: 'k8s',
      context: 'c',
      namespace: 'prod',
      pod: 'web',
      container: null
    } as const
    const o = { mark: 'm1', startIn: '/srv/my app' }
    const shell = ['sh', '-c', INNER_SHELL_IN, 'sh', '/srv/my app']
    expect(execCommand(web, tools, o).args).toEqual(
      ['exec', '-it', '-e', 'TERM=xterm-256color', '-e', 'FUYPLEX_TERM=m1', ID].concat(shell)
    )
    expect(execCommand(pod, tools, o).args.slice(8)).toEqual(
      ['env', 'TERM=xterm-256color', 'FUYPLEX_TERM=m1'].concat(shell)
    )
    // Not a folder in a container: the shell starts where the container does.
    for (const startIn of ['C:\\x', 'a/b', '/a\nb', ''])
      expect(execCommand(web, tools, { startIn }).args.at(-1)).toBe(INNER_SHELL)
    // The folder is an argument of its own, never part of the script.
    expect(execCommand(web, tools, { startIn: "/a'b" }).args.slice(-2)).toEqual(['sh', "/a'b"])
  })
  test('the folder of a running container shell', async () => {
    const web = { kind: 'docker', engine: 'docker', id: ID, name: 'web' } as const
    const calls: string[][] = []
    const says =
      (stdout: string, ok = true): Exec =>
      async (_f, args) => {
        calls.push(args)
        return { ok, stdout, stderr: '' }
      }
    expect(await containerCwd(web, tools, 'm1', says('/srv/my app\n'))).toBe('/srv/my app')
    expect(calls).toEqual([['exec', ID, 'sh', '-c', INNER_CWD, 'sh', 'm1']])
    const pod = { kind: 'k8s', context: 'c', namespace: 'n', pod: 'p', container: 'x' } as const
    expect(await containerCwd(pod, tools, 'm1', says('/data\n'))).toBe('/data')
    expect(calls[1].slice(0, 11)).toEqual([
      '--context',
      'c',
      'exec',
      '-n',
      'n',
      'p',
      '-c',
      'x',
      '--',
      'sh',
      '-c'
    ])
    expect(await containerCwd(web, tools, 'm1', says(''))).toBe(null)
    expect(await containerCwd(web, tools, 'm1', says('/x\n', false))).toBe(null)
    expect(await containerCwd(web, tools, 'm1', says("/it's\n"))).toBe("/it's")
    expect(await containerCwd(web, tools, 'm1', says('/a\nb\n'))).toBe(null)
    expect(await containerCwd(web, tools, 'm1', says('a\n'))).toBe(null)
    expect(await containerCwd(web, { docker: null, kubectl: null }, 'm1', says('/x'))).toBe(null)
  })
  test('targets from the renderer are checked', () => {
    expect(isContainerTarget({ kind: 'docker', engine: 'docker', id: ID, name: 'web' })).toBe(true)
    expect(
      isContainerTarget({ kind: 'docker', engine: 'docker', id: '--privileged', name: 'web' })
    ).toBe(false)
    expect(isContainerTarget({ kind: 'docker', engine: 'docker', id: ID, name: 'a b' })).toBe(false)
    expect(
      isContainerTarget({ kind: 'k8s', context: '-x', namespace: 'a', pod: 'b', container: null })
    ).toBe(false)
    expect(
      isContainerTarget({ kind: 'k8s', context: 'c', namespace: 'A', pod: 'b', container: null })
    ).toBe(false)
    expect(
      isContainerTarget({ kind: 'k8s', context: 'c', namespace: 'a', pod: 'b', container: 'x;y' })
    ).toBe(false)
    expect(
      containerTitle({ kind: 'k8s', context: 'c', namespace: 'prod', pod: 'web', container: 'app' })
    ).toBe('web / app (k8s prod)')
  })
  test('finds Docker Desktop installed for one user', () => {
    const want = 'C:\\Users\\me\\AppData\\Local\\Programs\\DockerDesktop\\resources\\bin'
    const t = findTools({ PATH: '', LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local' }, (p) =>
      p.startsWith(want)
    )
    if (process.platform === 'win32') {
      expect(t.docker?.file).toBe(`${want}\\docker.exe`)
      expect(t.kubectl).toBe(`${want}\\kubectl.exe`)
    }
  })
})
