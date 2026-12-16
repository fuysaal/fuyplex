import type { SFTPWrapper } from 'ssh2'
import { SshFailure, connectSsh, type SshDeps, type SshTarget } from '../sessions/ssh'
import type { SftpStatus } from '../../shared/sftp'
import { remoteFs, type RemoteFs } from './remoteFs'
import { OPENSSH_MISSING_TEXT, SystemSshError } from '../sessions/systemSsh'

/** Time allowed between login and the SFTP subsystem answering. */
const SFTP_START_MS = 15000

export interface SftpSession {
  /** The remote file system; throws NOT_READY before login or after close. */
  remote(): RemoteFs
  close(): void
}

/** SSH login (same host-key and auth flow as terminals) plus the SFTP subsystem. */
export function createSftpSession(
  target: SshTarget,
  deps: SshDeps,
  onStatus: (s: Omit<SftpStatus, 'id'>) => void
): SftpSession {
  let fsys: RemoteFs | null = null
  let wrapper: SFTPWrapper | null = null
  let lastError: string | null = null
  let subsystemTimer: ReturnType<typeof setTimeout> | undefined
  onStatus({ state: 'connecting', error: null, info: null })
  const link = connectSsh(target, deps, {
    info: (t) => onStatus({ state: 'connecting', error: null, info: t }),
    error: (t) => {
      lastError = t
    },
    ended: () => {
      clearTimeout(subsystemTimer)
      fsys?.markClosed()
      fsys = null
      wrapper = null
      onStatus({ state: 'closed', error: lastError, info: null })
    },
    ready: (client) => {
      // A server that never answers the subsystem request must not hang the pane.
      subsystemTimer = setTimeout(
        () => link.fail(new SshFailure('the server did not start SFTP')),
        SFTP_START_MS
      )
      client.sftp((err, sftp) => {
        clearTimeout(subsystemTimer)
        if (err) return link.fail(err)
        if (link.isFinished()) {
          sftp.end()
          return
        }
        wrapper = sftp
        fsys = remoteFs(sftp)
        sftp.on('close', () => link.finish(null))
        onStatus({ state: 'ready', error: null, info: null })
      })
    }
  })
  return {
    remote: () => {
      if (!fsys) throw new Error('NOT_READY')
      return fsys
    },
    close: () => {
      try {
        wrapper?.end()
      } catch {
        /* already closed */
      }
      link.finish(null)
    }
  }
}

/**
 * SFTP on the connection of an open SSH terminal (also one that is not a saved
 * host). Closing it leaves the terminal connected; the terminal ending closes it.
 */
export function sftpOverSession(
  open: () => Promise<SFTPWrapper>,
  onStatus: (s: Omit<SftpStatus, 'id'>) => void,
  startMs = SFTP_START_MS
): SftpSession {
  let fsys: RemoteFs | null = null
  let wrapper: SFTPWrapper | null = null
  let closed = false
  const end = (error: string | null): void => {
    if (closed) return
    closed = true
    fsys?.markClosed()
    fsys = null
    onStatus({ state: 'closed', error, info: null })
  }
  onStatus({ state: 'connecting', error: null, info: null })
  const timer = setTimeout(() => end('the server did not start SFTP'), startMs)
  open().then(
    (sftp) => {
      clearTimeout(timer)
      if (closed) return sftp.end()
      wrapper = sftp
      fsys = remoteFs(sftp)
      sftp.on('close', () => end(null))
      onStatus({ state: 'ready', error: null, info: null })
    },
    (err: unknown) => {
      clearTimeout(timer)
      end(
        err instanceof Error && err.message === 'NOT_READY'
          ? 'the terminal is not connected'
          : err instanceof SystemSshError
            ? err.message
            : err instanceof Error && err.message === 'OPENSSH_MISSING'
              ? OPENSSH_MISSING_TEXT
              : err instanceof Error && err.message === 'PROXY_WITH_JUMP'
                ? 'Windows OpenSSH cannot use a proxy together with jump hosts'
                : 'the server did not start SFTP'
      )
    }
  )
  return {
    remote: () => {
      if (!fsys) throw new Error('NOT_READY')
      return fsys
    },
    close: () => {
      try {
        wrapper?.end()
      } catch {
        /* already closed */
      }
      end(null)
    }
  }
}
