import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { utils } from 'ssh2'
import { KnownHosts } from '../../src/main/store/knownHosts'
import { createSftpSession, type SftpSession } from '../../src/main/sftp/session'
import { localFs } from '../../src/main/sftp/localFs'
import { TransferQueue } from '../../src/main/sftp/transfers'
import {
  fakePerms,
  sftpRequests,
  startSftpServer,
  type SftpTestServer
} from '../helpers/sftpServer'
import type { SftpStatus } from '../../src/shared/sftp'

let dir: string
let server: SftpTestServer
let session: SftpSession | null = null

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-sftp-'))
  server = await startSftpServer({
    root: path.join(dir, 'remote'),
    user: 'alice',
    password: 'pw',
    hostKey: utils.generateKeyPairSync('ecdsa', { bits: 256 }).private
  })
})
afterEach(async () => {
  session?.close()
  session = null
  await server.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

function connect(
  port: number,
  password: string,
  statuses: Array<Omit<SftpStatus, 'id'>>
): SftpSession {
  return createSftpSession(
    {
      host: '127.0.0.1',
      port,
      username: 'alice',
      auth: 'password',
      keyPath: null,
      secret: password
    },
    {
      knownHosts: new KnownHosts(path.join(dir, 'known_hosts')),
      prompts: { verifyHostKey: async () => true, askSecret: async () => null },
      readFile: (f) => fs.readFileSync(f)
    },
    (s) => statuses.push(s)
  )
}

async function open(password = 'pw'): Promise<{ statuses: Array<Omit<SftpStatus, 'id'>> }> {
  const statuses: Array<Omit<SftpStatus, 'id'>> = []
  session = connect(server.port, password, statuses)
  await expect.poll(() => statuses.at(-1)?.state, { timeout: 10000 }).toMatch(/ready|closed/)
  return { statuses }
}

test('logs in, lists the home folder and manages remote files', async () => {
  fs.writeFileSync(path.join(dir, 'remote', 'home', 'notes.txt'), 'hello')
  const { statuses } = await open()
  expect(statuses.at(-1)).toMatchObject({ state: 'ready', error: null })
  const r = session!.remote()
  expect(await r.home()).toBe('/home')
  expect(await r.list('/home')).toEqual([
    expect.objectContaining({ name: 'notes.txt', kind: 'file', size: 5 })
  ])
  await r.mkdir('/home/sub')
  fs.writeFileSync(path.join(dir, 'remote', 'home', 'sub', 'x'), 'x')
  await r.rename('/home/notes.txt', '/home/renamed.txt')
  expect((await r.list('/home')).map((e) => e.name).sort()).toEqual(['renamed.txt', 'sub'])
  await r.remove('/home/sub')
  expect(fs.existsSync(path.join(dir, 'remote', 'home', 'sub'))).toBe(false)
})

test('wrong password ends with a readable error', async () => {
  const { statuses } = await open('nope')
  expect(statuses.at(-1)?.state).toBe('closed')
  expect(statuses.at(-1)?.error).toMatch(/auth/i)
  expect(() => session!.remote()).toThrow('NOT_READY')
})

test('upload and download through the transfer queue', async () => {
  await open()
  const local = path.join(dir, 'local')
  fs.mkdirSync(path.join(local, 'site', 'css'), { recursive: true })
  fs.writeFileSync(path.join(local, 'site', 'index.html'), '<h1>hi</h1>')
  fs.writeFileSync(path.join(local, 'site', 'css', 'a.css'), 'body{}')
  const q = new TransferQueue(() => {}, { progressMs: 0 })
  const r = session!.remote()
  q.add({
    owner: 'p',
    from: null,
    to: 's',
    src: localFs,
    srcPath: path.join(local, 'site'),
    dst: r,
    dstDir: '/home'
  })
  await q.whenIdle()
  expect(q.list()[0]).toMatchObject({ status: 'done', total: 17, bytes: 17 })
  expect(fs.readFileSync(path.join(dir, 'remote', 'home', 'site', 'css', 'a.css'), 'utf8')).toBe(
    'body{}'
  )
  const back = path.join(dir, 'back')
  fs.mkdirSync(back)
  q.add({
    owner: 'p',
    from: 's',
    to: null,
    src: r,
    srcPath: '/home/site/index.html',
    dst: localFs,
    dstDir: back
  })
  await q.whenIdle()
  expect(fs.readFileSync(path.join(back, 'index.html'), 'utf8')).toBe('<h1>hi</h1>')
})

test('closing the session mid-upload never wedges the queue', async () => {
  await open()
  const local = path.join(dir, 'up')
  fs.mkdirSync(local)
  fs.writeFileSync(path.join(local, 'big.bin'), Buffer.alloc(30 * 1024 * 1024, 3))
  fs.writeFileSync(path.join(local, 'small.txt'), 's')
  const q = new TransferQueue(() => {}, { progressMs: 0 })
  const r = session!.remote()
  const big = q.add({
    owner: 'p',
    from: null,
    to: 's',
    src: localFs,
    srcPath: path.join(local, 'big.bin'),
    dst: r,
    dstDir: '/home'
  })
  const after = q.add({
    owner: 'p',
    from: null,
    to: null,
    src: localFs,
    srcPath: path.join(local, 'small.txt'),
    dst: localFs,
    dstDir: dir
  })
  await expect.poll(() => q.list()[0].bytes, { timeout: 10000 }).toBeGreaterThan(0)
  session!.close()
  q.endSession('s')
  await q.whenIdle()
  expect(q.list().find((t) => t.id === big.id)?.status).toBe('failed')
  expect(q.list().find((t) => t.id === after.id)?.status).toBe('done')
  await expect(r.list('/home')).rejects.toThrow('NOT_READY')
}, 30000)

test('copies a folder from one server to another', async () => {
  await open()
  const other = await startSftpServer({
    root: path.join(dir, 'remote2'),
    user: 'alice',
    password: 'pw',
    hostKey: utils.generateKeyPairSync('ecdsa', { bits: 256 }).private
  })
  const statuses: Array<Omit<SftpStatus, 'id'>> = []
  const second = connect(other.port, 'pw', statuses)
  try {
    await expect.poll(() => statuses.at(-1)?.state, { timeout: 10000 }).toBe('ready')
    fs.mkdirSync(path.join(dir, 'remote', 'home', 'logs'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'remote', 'home', 'logs', 'app.log'), 'line\n')
    fs.mkdirSync(path.join(dir, 'remote2', 'srv'), { recursive: true })
    const q = new TransferQueue(() => {}, { progressMs: 0 })
    const t = q.add({
      owner: 'p',
      from: 'a',
      to: 'b',
      src: session!.remote(),
      srcPath: '/home/logs',
      dst: second.remote(),
      dstDir: '/srv'
    })
    expect(t.direction).toBe('copy')
    await q.whenIdle()
    expect(q.list()[0]).toMatchObject({ status: 'done', bytes: 5 })
    expect(fs.readFileSync(path.join(dir, 'remote2', 'srv', 'logs', 'app.log'), 'utf8')).toBe(
      'line\n'
    )
  } finally {
    second.close()
    await other.close()
  }
}, 30000)

test('SFTP over an existing connection: no second login, closing it leaves the connection', async () => {
  const { Client } = await import('ssh2')
  const { sftpOverSession } = await import('../../src/main/sftp/session')
  const client = new Client()
  await new Promise<void>((resolve, reject) => {
    client.on('ready', () => resolve())
    client.on('error', reject)
    client.connect({ host: '127.0.0.1', port: server.port, username: 'alice', password: 'pw' })
  })
  try {
    const statuses: Array<Omit<SftpStatus, 'id'>> = []
    const open = (): Promise<import('ssh2').SFTPWrapper> =>
      new Promise((res, rej) => client.sftp((e, s) => (e ? rej(e) : res(s))))
    const s = sftpOverSession(open, (st) => statuses.push(st))
    await expect.poll(() => statuses.at(-1)?.state, { timeout: 10000 }).toBe('ready')
    expect(await s.remote().home()).toBe('/home')
    s.close()
    expect(statuses.at(-1)?.state).toBe('closed')
    expect(() => s.remote()).toThrow('NOT_READY')
    // The connection is still usable: a new SFTP channel opens on it.
    const again = sftpOverSession(open, () => {})
    await expect
      .poll(() => {
        try {
          again.remote()
          return true
        } catch {
          return false
        }
      })
      .toBe(true)
    again.close()
  } finally {
    client.end()
  }
})

test('SFTP over a closed terminal reports it', async () => {
  const { sftpOverSession } = await import('../../src/main/sftp/session')
  const statuses: Array<Omit<SftpStatus, 'id'>> = []
  sftpOverSession(
    () => Promise.reject(new Error('NOT_READY')),
    (st) => statuses.push(st)
  )
  await expect
    .poll(() => statuses.at(-1))
    .toEqual({
      state: 'closed',
      error: 'the terminal is not connected',
      info: null
    })
})

test('remote edit: saves upload, a change on the server is never overwritten silently', async () => {
  const { RemoteEdits, isRunnable, localName } = await import('../../src/main/sftp/remoteEdit')
  await open()
  const remoteFile = path.join(dir, 'remote', 'home', 'app.conf')
  fs.writeFileSync(remoteFile, 'port=80\n')
  const states: string[] = []
  let opened = ''
  const edits = new RemoteEdits(
    (e) => states.push(e.state),
    async (f) => {
      opened = f
    }
  )
  const e = await edits.open('s', session!.remote(), '/home/app.conf')
  expect(fs.readFileSync(opened, 'utf8')).toBe('port=80\n')

  fs.writeFileSync(opened, 'port=8080\n')
  await expect
    .poll(() => fs.readFileSync(remoteFile, 'utf8'), { timeout: 10000 })
    .toBe('port=8080\n')
  await expect.poll(() => states.at(-1)).toBe('saved')

  // Someone else changes the file on the server; our next save waits.
  await new Promise((r) => setTimeout(r, 1100))
  fs.writeFileSync(remoteFile, 'port=9090 # theirs\n')
  fs.writeFileSync(opened, 'port=1\n')
  await expect.poll(() => states.at(-1), { timeout: 10000 }).toBe('conflict')
  expect(fs.readFileSync(remoteFile, 'utf8')).toBe('port=9090 # theirs\n')
  edits.force(e.id)
  await expect.poll(() => fs.readFileSync(remoteFile, 'utf8'), { timeout: 10000 }).toBe('port=1\n')

  edits.stop(e.id)
  expect(fs.existsSync(opened)).toBe(false)
  expect(states.at(-1)).toBe('closed')

  expect(isRunnable('evil.BAT')).toBe(true)
  expect(isRunnable('x.lnk')).toBe(true)
  expect(isRunnable('nginx.conf')).toBe(false)
  expect(localName('a:b*c?.txt')).toBe('a_b_c_.txt')
  expect(localName('CON.txt')).toBe('_CON.txt')
  expect(localName('trail. ')).toBe('trail')
}, 30000)

test('remote edit: a save is uploaded even when the folder watcher misses it (macOS FSEvents)', async () => {
  const { RemoteEdits } = await import('../../src/main/sftp/remoteEdit')
  await open()
  const remoteFile = path.join(dir, 'remote', 'home', 'missed.conf')
  fs.writeFileSync(remoteFile, 'a=1\n')
  // A watcher that never reports anything, as when FSEvents drops an event.
  const silent = vi
    .spyOn(fs, 'watch')
    .mockImplementation(() => ({ close: () => {} }) as unknown as fs.FSWatcher)
  const states: string[] = []
  let opened = ''
  const edits = new RemoteEdits(
    (e) => states.push(e.state),
    async (f) => {
      opened = f
    }
  )
  try {
    const e = await edits.open('s', session!.remote(), '/home/missed.conf')
    expect(silent).toHaveBeenCalled()
    // A different size: some file systems keep the same mtime for writes this close.
    fs.writeFileSync(opened, 'a=22\n')
    await expect.poll(() => fs.readFileSync(remoteFile, 'utf8'), { timeout: 10000 }).toBe('a=22\n')
    await expect.poll(() => states.at(-1)).toBe('saved')
    // Nothing changed locally since: the poll opens nothing on the server again.
    const opens = (): number =>
      sftpRequests.opens.filter((o) => o.path === '/home/missed.conf').length
    const n = states.length
    const o = opens()
    expect(o).toBeGreaterThan(0)
    await new Promise((r) => setTimeout(r, 2500))
    expect(opens()).toBe(o)
    expect(states.length).toBe(n)
    edits.stop(e.id)
  } finally {
    silent.mockRestore()
    edits.stopAll()
  }
}, 30000)

test('uploads never create world-writable files; overwriting keeps the old permissions', async () => {
  await open()
  sftpRequests.opens.length = 0
  sftpRequests.mkdirs.length = 0
  const local = path.join(dir, 'perm')
  fs.mkdirSync(path.join(local, 'd'), { recursive: true })
  fs.writeFileSync(path.join(local, 'd', 'new.txt'), 'n')
  fs.writeFileSync(path.join(path.join(dir, 'remote', 'home'), 'secret.env'), 'old')
  fs.writeFileSync(path.join(local, 'secret.env'), 'new')
  fakePerms.set('/home/secret.env', 0o600)
  const q = new TransferQueue(() => {}, { progressMs: 0 })
  const r = session!.remote()
  const up = (name: string): void => {
    q.add({
      owner: 'p',
      from: null,
      to: 's',
      src: localFs,
      srcPath: path.join(local, name),
      dst: r,
      dstDir: '/home'
    })
  }
  up('d')
  await q.whenIdle()
  expect(sftpRequests.mkdirs.find((m) => m.path === '/home/d')?.mode).toBe(0o755)
  expect(sftpRequests.opens.find((o) => o.path.startsWith('/home/d/new.txt'))?.mode).toBe(0o644)
  up('secret.env')
  await q.whenIdle()
  const id = q.list().at(-1)!.id
  q.retry(id, true)
  await q.whenIdle()
  expect(fs.readFileSync(path.join(path.join(dir, 'remote', 'home'), 'secret.env'), 'utf8')).toBe(
    'new'
  )
  const last = sftpRequests.opens.filter((o) => o.path.startsWith('/home/secret.env')).at(-1)
  expect(last?.mode).toBe(0o600)
  fakePerms.clear()
})

test('pipelined transfers keep bytes in order (large random file both ways, empty file)', async () => {
  await open()
  const crypto = await import('node:crypto')
  const local = path.join(dir, 'pipe')
  fs.mkdirSync(local)
  const data = crypto.randomBytes(5 * 1024 * 1024 + 123)
  fs.writeFileSync(path.join(local, 'rand.bin'), data)
  fs.writeFileSync(path.join(local, 'empty.txt'), '')
  const q = new TransferQueue(() => {}, { progressMs: 0 })
  const r = session!.remote()
  for (const n of ['rand.bin', 'empty.txt'])
    q.add({
      owner: 'p',
      from: null,
      to: 's',
      src: localFs,
      srcPath: path.join(local, n),
      dst: r,
      dstDir: '/home'
    })
  await q.whenIdle()
  const remote = path.join(dir, 'remote', 'home')
  expect(fs.readFileSync(path.join(remote, 'rand.bin')).equals(data)).toBe(true)
  expect(fs.statSync(path.join(remote, 'empty.txt')).size).toBe(0)
  const back = path.join(dir, 'pipe-back')
  fs.mkdirSync(back)
  for (const n of ['rand.bin', 'empty.txt'])
    q.add({
      owner: 'p',
      from: 's',
      to: null,
      src: r,
      srcPath: '/home/' + n,
      dst: localFs,
      dstDir: back
    })
  await q.whenIdle()
  expect(q.list().every((t) => t.status === 'done')).toBe(true)
  expect(fs.readFileSync(path.join(back, 'rand.bin')).equals(data)).toBe(true)
  expect(fs.statSync(path.join(back, 'empty.txt')).size).toBe(0)
}, 60_000)

test('a broken upload and download continue over a new connection', async () => {
  await open()
  const crypto = await import('node:crypto')
  const local = path.join(dir, 'resume')
  fs.mkdirSync(local)
  const data = crypto.randomBytes(24 * 1024 * 1024 + 5)
  fs.writeFileSync(path.join(local, 'up.bin'), data)
  const remote = path.join(dir, 'remote', 'home')
  fs.writeFileSync(path.join(remote, 'down.bin'), data)

  let alive = 's1'
  let breakAt = 8 * 1024 * 1024
  const q: TransferQueue = new TransferQueue(
    (t) => {
      if (t.status !== 'running' || t.bytes < breakAt) return
      breakAt = Infinity
      const dead = alive
      alive = ''
      session!.close()
      q.endSession(dead)
    },
    {
      progressMs: 0,
      isAlive: (id) => id === alive,
      revive: () => (alive === '' ? null : { id: alive, fs: session!.remote() })
    }
  )
  const both = [
    { from: null, to: 's1', src: localFs, srcPath: path.join(local, 'up.bin') },
    { from: 's2', to: null, dst: localFs, srcPath: '/home/down.bin', dstDir: local }
  ]
  for (const [i, j] of both.entries()) {
    const r = session!.remote()
    const t = q.add({ owner: 'p', src: r, dst: r, dstDir: '/home', ...j })
    await q.whenIdle()
    const info = (): typeof t => q.list().find((x) => x.id === t.id)!
    expect(info()).toMatchObject({ status: 'failed', resumable: true, error: 'Connection closed' })
    // Still no connection: the retry says so and loses nothing.
    q.retry(t.id, false)
    expect(info()).toMatchObject({ status: 'failed', resumable: true, error: 'Not connected' })
    await open()
    alive = `s${i + 2}`
    q.retry(t.id, false)
    await q.whenIdle()
    expect(info()).toMatchObject({ status: 'done', bytes: data.length })
    breakAt = 8 * 1024 * 1024
  }
  expect(fs.readFileSync(path.join(remote, 'up.bin')).equals(data)).toBe(true)
  expect(fs.readFileSync(path.join(local, 'down.bin')).equals(data)).toBe(true)
  expect([...fs.readdirSync(remote), ...fs.readdirSync(local)].sort()).toEqual([
    'down.bin',
    'down.bin',
    'up.bin',
    'up.bin'
  ])
}, 60_000)
