import type { SendKind } from './FilePanel'
import type { Side } from '../../../../shared/sftp'

/**
 * What a file panel shows: this PC, a saved SSH host, or the connection of an
 * open SSH terminal (also one that is not a saved host).
 */
export type Source =
  | { kind: 'local' }
  | { kind: 'ssh'; hostId: string }
  | {
      kind: 'session'
      sessionId: string
      /** "user@host" of the terminal. */
      title: string
      /** Folder to open first (the terminal's), else the home folder. */
      startPath?: string
    }

export const sourceKey = (s: Source): string =>
  s.kind === 'local' ? 'local' : s.kind === 'ssh' ? `ssh:${s.hostId}` : `session:${s.sessionId}`

/** Inverse of sourceKey; terminal connections are looked up in `known`. */
export function sourceFromKey(k: string, known: readonly Source[] = []): Source {
  if (k.startsWith('ssh:')) return { kind: 'ssh', hostId: k.slice(4) }
  return known.find((s) => sourceKey(s) === k) ?? { kind: 'local' }
}

/** Send button of a panel whose files go to a panel of side `to`. */
export function sendKind(from: Side, to: Side): SendKind {
  if (from === 'local' && to === 'remote') return 'upload'
  if (from === 'remote' && to === 'local') return 'download'
  return 'copy'
}

/** Accessible names of the two panels: by side, or by position when both match. */
export function panelNames(left: Side, right: Side): [string, string] {
  if (left === right) return ['Left', 'Right']
  const n = (s: Side): string => (s === 'local' ? 'Local' : 'Remote')
  return [n(left), n(right)]
}
