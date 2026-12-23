import { Readable, Writable } from 'node:stream'
import type { OpenMode, SFTPWrapper } from 'ssh2'

/**
 * Pipelined SFTP streams. ssh2's createReadStream/createWriteStream send one request
 * and wait for its reply before the next, so a 100 MB download over a LAN took 73 s
 * (1.4 MB/s). These keep up to `depth` requests in flight, like OpenSSH's sftp client
 * (measured: 76 MB/s down, 125 MB/s up on the same VM).
 */

export const CHUNK = 32 * 1024
export const DEPTH = 32

type Sftp = Pick<SFTPWrapper, 'open' | 'close' | 'read' | 'write' | 'fstat'>

const openFile = (sftp: Sftp, p: string, flags: OpenMode, mode?: number): Promise<Buffer> =>
  new Promise((resolve, reject) =>
    sftp.open(p, flags, mode === undefined ? {} : { mode }, (err, h) =>
      err ? reject(err) : resolve(h)
    )
  )

const closeFile = (sftp: Sftp, h: Buffer): Promise<void> =>
  new Promise((resolve) => sftp.close(h, () => resolve()))

/** Reads a remote file in order, from `start`, with several reads in flight. */
export function parallelReadStream(
  sftp: Sftp,
  p: string,
  opts: { start?: number } = {},
  depth = DEPTH
): Readable {
  let handle: Buffer | null = null
  let size = 0
  let next = opts.start ?? 0 // next offset to request
  let emit = next // next offset to push in order
  let inFlight = 0
  let ended = false
  let failed = false
  // push() said the consumer is full; Node calls _read again when it drains.
  let paused = false
  const ready = new Map<number, Buffer>()

  const stream = new Readable({ highWaterMark: CHUNK * depth })

  const fail = (err: Error): void => {
    if (failed) return
    failed = true
    stream.destroy(err)
  }

  const flush = (): void => {
    let chunk = ready.get(emit)
    while (chunk && emit < size) {
      ready.delete(emit)
      emit += chunk.length
      if (!stream.push(chunk)) paused = true
      chunk = ready.get(emit)
    }
    if (!ended && emit >= size && inFlight === 0) {
      ended = true
      stream.push(null)
    }
  }

  const request = (pos: number, len: number): void => {
    inFlight++
    const buf = Buffer.allocUnsafe(len)
    sftp.read(handle!, buf, 0, len, pos, (err, n) => {
      inFlight--
      if (err) return fail(err)
      if (n === 0) {
        // End of file before the size fstat gave: the file shrank meanwhile.
        size = Math.min(size, pos)
      } else {
        ready.set(pos, buf.subarray(0, n))
        // A short read (server limit): ask for the rest of this chunk.
        if (n < len && pos + n < size) request(pos + n, len - n)
      }
      flush()
      pump()
    })
  }

  const pump = (): void => {
    if (!handle || failed) return
    while (!paused && inFlight < depth && next < size) {
      const len = Math.min(CHUNK, size - next)
      request(next, len)
      next += len
    }
  }

  stream._read = () => {
    paused = false
    pump()
  }
  stream._destroy = (err, cb) => {
    const h = handle
    handle = null
    if (h) void closeFile(sftp, h).then(() => cb(err))
    else cb(err)
  }

  openFile(sftp, p, 'r')
    .then(
      (h) =>
        new Promise<void>((resolve, reject) => {
          if (stream.destroyed) {
            void closeFile(sftp, h)
            return resolve()
          }
          handle = h
          sftp.fstat(h, (err, st) => {
            if (err) return reject(err)
            size = st.size
            resolve()
          })
        })
    )
    .then(() => {
      if (stream.destroyed) return
      if (next >= size) flush()
      else pump()
    })
    .catch((err: Error) => fail(err))
  return stream
}

/**
 * Writes a remote file with several writes in flight. `flags` 'r+' continues an
 * existing file at `start`.
 */
export function parallelWriteStream(
  sftp: Sftp,
  p: string,
  opts: { flags: 'w' | 'wx' | 'r+'; mode?: number; start?: number },
  depth = DEPTH
): Writable {
  let handle: Promise<Buffer> | null = null
  let pos = opts.start ?? 0
  let inFlight = 0
  let error: Error | null = null
  const waiters: Array<() => void> = []
  const wake = (): void => {
    while (waiters.length && (inFlight < depth || error)) waiters.shift()!()
  }
  const getHandle = (): Promise<Buffer> => (handle ??= openFile(sftp, p, opts.flags, opts.mode))

  const send = (h: Buffer, buf: Buffer, at: number): void => {
    inFlight++
    sftp.write(h, buf, 0, buf.length, at, (err) => {
      inFlight--
      if (err && !error) error = err
      wake()
    })
  }

  const writeChunk = async (chunk: Buffer): Promise<void> => {
    const h = await getHandle()
    for (let off = 0; off < chunk.length; off += CHUNK) {
      if (error) throw error
      if (inFlight >= depth) await new Promise<void>((r) => waiters.push(r))
      if (error) throw error
      const part = chunk.subarray(off, Math.min(chunk.length, off + CHUNK))
      send(h, part, pos)
      pos += part.length
    }
  }

  const drain = async (): Promise<void> => {
    while (inFlight > 0) await new Promise<void>((r) => waiters.push(r))
    if (error) throw error
  }

  return new Writable({
    highWaterMark: CHUNK * depth,
    write(chunk: Buffer, _enc, cb) {
      writeChunk(chunk).then(() => cb(), cb)
    },
    final(cb) {
      // An empty file still has to be created.
      getHandle()
        .then(async (h) => {
          await drain()
          await new Promise<void>((resolve, reject) =>
            sftp.close(h, (err) => (err ? reject(err) : resolve()))
          )
          handle = null
        })
        .then(() => cb(), cb)
    },
    destroy(err, cb) {
      const h = handle
      handle = null
      if (!h) return cb(err)
      h.then(
        async (x) => {
          await drain().catch(() => {})
          await closeFile(sftp, x)
        },
        () => {}
      ).then(() => cb(err))
    }
  })
}
