/**
 * Minimal SSH + SFTP server for tests: password login, SFTP rooted at a local folder.
 * Only the requests Fuyplex sends are implemented.
 */
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { Server, utils, type Connection, type SFTPWrapper } from 'ssh2'

const { STATUS_CODE, flagsToString } = utils.sftp

export interface SftpTestServer {
  port: number
  close(): Promise<void>
}

/** What the client asked for: OPEN / MKDIR permission bits (undefined when none were sent). */
export const sftpRequests: {
  opens: Array<{ path: string; mode?: number }>
  mkdirs: Array<{ path: string; mode?: number }>
} = {
  opens: [],
  mkdirs: []
}
/** Permission bits STAT reports for a path ('/home/x'), standing in for Unix modes on Windows. */
export const fakePerms = new Map<string, number>()

function attrsOf(st: fs.Stats): {
  mode: number
  uid: number
  gid: number
  size: number
  atime: number
  mtime: number
} {
  return {
    mode: st.mode,
    uid: 0,
    gid: 0,
    size: st.size,
    atime: Math.floor(st.atimeMs / 1000),
    mtime: Math.floor(st.mtimeMs / 1000)
  }
}

function serve(sftp: SFTPWrapper, root: string): void {
  const real = (p: string): string => {
    const clean = path.posix.normalize('/' + p.replace(/\\/g, '/'))
    return path.join(root, ...clean.split('/').filter(Boolean))
  }
  const handles = new Map<number, { fd?: number; dir?: string[]; path: string }>()
  let next = 1
  const handle = (h: Buffer): number => h.readUInt32BE(0)
  const newHandle = (v: { fd?: number; dir?: string[]; path: string }): Buffer => {
    const id = next++
    handles.set(id, v)
    const b = Buffer.alloc(4)
    b.writeUInt32BE(id)
    return b
  }
  const fail = (id: number, err: unknown): void => {
    const code = (err as { code?: string }).code
    sftp.status(id, code === 'ENOENT' ? STATUS_CODE.NO_SUCH_FILE : STATUS_CODE.FAILURE)
  }

  sftp.on('REALPATH', (id, p) => {
    const abs = path.posix.normalize(p === '.' || p === '' ? '/home' : '/' + p)
    sftp.name(id, [{ filename: abs, longname: abs, attrs: {} as never }])
  })
  for (const ev of ['STAT', 'LSTAT'] as const) {
    sftp.on(ev, (id, p) => {
      try {
        const st = ev === 'STAT' ? fs.statSync(real(p)) : fs.lstatSync(real(p))
        const a = attrsOf(st)
        const perm = fakePerms.get(path.posix.normalize('/' + p))
        if (perm !== undefined) a.mode = (a.mode & ~0o7777) | perm
        sftp.attrs(id, a)
      } catch (e) {
        fail(id, e)
      }
    })
  }
  sftp.on('OPENDIR', (id, p) => {
    try {
      const names = fs.readdirSync(real(p))
      sftp.handle(id, newHandle({ dir: names, path: real(p) }))
    } catch (e) {
      fail(id, e)
    }
  })
  sftp.on('READDIR', (id, h) => {
    const d = handles.get(handle(h))
    if (!d?.dir) return sftp.status(id, STATUS_CODE.FAILURE)
    if (d.dir.length === 0) return sftp.status(id, STATUS_CODE.EOF)
    const batch = d.dir.splice(0)
    sftp.name(
      id,
      batch.map((n) => ({
        filename: n,
        longname: n,
        attrs: attrsOf(fs.lstatSync(path.join(d.path, n)))
      }))
    )
  })
  sftp.on('OPEN', (id, p, flags, attrs) => {
    sftpRequests.opens.push({ path: path.posix.normalize('/' + p), mode: attrs?.mode })
    try {
      const fd = fs.openSync(real(p), flagsToString(flags) ?? 'r')
      sftp.handle(id, newHandle({ fd, path: real(p) }))
    } catch (e) {
      fail(id, e)
    }
  })
  sftp.on('READ', (id, h, offset, len) => {
    const f = handles.get(handle(h))
    if (f?.fd === undefined) return sftp.status(id, STATUS_CODE.FAILURE)
    const buf = Buffer.alloc(len)
    const n = fs.readSync(f.fd, buf, 0, len, offset)
    if (n === 0) return sftp.status(id, STATUS_CODE.EOF)
    sftp.data(id, buf.subarray(0, n))
  })
  sftp.on('WRITE', (id, h, offset, data) => {
    const f = handles.get(handle(h))
    if (f?.fd === undefined) return sftp.status(id, STATUS_CODE.FAILURE)
    fs.writeSync(f.fd, data, 0, data.length, offset)
    sftp.status(id, STATUS_CODE.OK)
  })
  sftp.on('FSTAT', (id, h) => {
    const f = handles.get(handle(h))
    if (f?.fd === undefined) return sftp.status(id, STATUS_CODE.FAILURE)
    sftp.attrs(id, attrsOf(fs.fstatSync(f.fd)))
  })
  for (const ev of ['FSETSTAT', 'SETSTAT'] as const)
    sftp.on(ev, (id) => sftp.status(id, STATUS_CODE.OK))
  sftp.on('CLOSE', (id, h) => {
    const f = handles.get(handle(h))
    if (f?.fd !== undefined) fs.closeSync(f.fd)
    handles.delete(handle(h))
    sftp.status(id, STATUS_CODE.OK)
  })
  const simple = (ev: 'MKDIR' | 'RMDIR' | 'REMOVE', op: (p: string) => void): void => {
    sftp.on(ev, (id: number, p: string) => {
      try {
        op(real(p))
        sftp.status(id, STATUS_CODE.OK)
      } catch (e) {
        fail(id, e)
      }
    })
  }
  sftp.on('MKDIR', (_id, p, attrs) => {
    sftpRequests.mkdirs.push({ path: path.posix.normalize('/' + p), mode: attrs?.mode })
  })
  simple('MKDIR', (p) => fs.mkdirSync(p))
  simple('RMDIR', (p) => fs.rmdirSync(p))
  simple('REMOVE', (p) => fs.unlinkSync(p))
  sftp.on('RENAME', (id, a, b) => {
    try {
      fs.renameSync(real(a), real(b))
      sftp.status(id, STATUS_CODE.OK)
    } catch (e) {
      fail(id, e)
    }
  })
}

/** Starts a server on 127.0.0.1; `root/home` is the login folder. */
export async function startSftpServer(opts: {
  root: string
  user: string
  password: string
  hostKey: string
}): Promise<SftpTestServer> {
  fs.mkdirSync(path.join(opts.root, 'home'), { recursive: true })
  const conns: Connection[] = []
  const server = new Server({ hostKeys: [opts.hostKey] }, (conn) => {
    conns.push(conn)
    conn.on('error', () => {})
    conn.on('authentication', (ctx) => {
      if (ctx.method === 'password' && ctx.username === opts.user && ctx.password === opts.password)
        ctx.accept()
      else ctx.reject(['password'])
    })
    conn.on('ready', () => {
      // ssh -L / -D / jump hosts: open a TCP connection on the server side.
      conn.on('tcpip', (accept, reject, info) => {
        const sock = net.connect(info.destPort, info.destIP)
        sock.once('connect', () => {
          const ch = accept()
          ch.pipe(sock).pipe(ch)
          ch.on('error', () => sock.destroy())
        })
        sock.once('error', () => reject())
      })
      // ssh -R: listen on the "server" side and send connections back to the client.
      const listeners: net.Server[] = []
      conn.on('request', (accept, reject, name, info) => {
        if (name !== 'tcpip-forward' || !accept) return reject?.()
        const { bindAddr, bindPort } = info as { bindAddr: string; bindPort: number }
        const srv = net.createServer((sock) => {
          conn.forwardOut(
            bindAddr,
            bindPort,
            sock.remoteAddress ?? '127.0.0.1',
            sock.remotePort ?? 0,
            (err, ch) => {
              if (err) {
                sock.destroy()
                return
              }
              sock.pipe(ch).pipe(sock)
            }
          )
        })
        srv.listen(bindPort, '127.0.0.1', () => accept())
        listeners.push(srv)
      })
      conn.on('close', () => listeners.forEach((l) => l.close()))
      conn.on('session', (accept) => {
        const s = accept()
        s.on('sftp', (acceptSftp) => serve(acceptSftp(), opts.root))
        s.on('pty', (a) => a())
        s.on('shell', (a) => {
          const ch = a()
          ch.write('READY\r\n')
          // An echo; `cd <folder>` also tells the folder, as shells with OSC 7 do.
          let line = ''
          ch.on('data', (d: Buffer) => {
            ch.write(d)
            line += d.toString()
            const cd = /cd (\/\S*)\r/.exec(line)
            if (cd) ch.write(`\x1b]7;file://testhost${cd[1]}\x07`)
            if (line.includes('\r')) line = ''
          })
        })
      })
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  return {
    port: (server.address() as net.AddressInfo).port,
    close: () =>
      new Promise((r) => {
        for (const c of conns) c.end()
        server.close(() => r())
      })
  }
}
