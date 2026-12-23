/** The folder each terminal session is in, for file panels that follow a terminal. */

export interface FolderWatcher {
  /** The shell told its folder. */
  folder(path: string): void
  /** Enter was pressed: the folder may be another one now. */
  ran(): void
}

interface Known {
  /** Machine of the first report; a nested `ssh` reports folders of another one. */
  host: string | null
  path: string | null
}

const known = new Map<string, Known>()
const watchers = new Map<string, Set<FolderWatcher>>()

export const terminalFolder = {
  /** `host` is the machine an OSC 7 report names; '' when it names none. */
  report(sessionId: string, host: string, path: string): void {
    if (!path.startsWith('/')) return
    const k = known.get(sessionId) ?? { host: null, path: null }
    if (host !== '') {
      if (k.host !== null && k.host !== host) return
      k.host = host
    }
    known.set(sessionId, k)
    if (k.path === path) return
    k.path = path
    for (const w of [...(watchers.get(sessionId) ?? [])]) w.folder(path)
  },
  ran(sessionId: string): void {
    for (const w of [...(watchers.get(sessionId) ?? [])]) w.ran()
  },
  /** The folder the shell told last; null when it never does. */
  last(sessionId: string): string | null {
    return known.get(sessionId)?.path ?? null
  },
  /** What the shell told so far, to `report` again in another window. */
  told(sessionId: string): { host: string; path: string } | null {
    const k = known.get(sessionId)
    return k?.path ? { host: k.host ?? '', path: k.path } : null
  },
  watch(sessionId: string, w: FolderWatcher): () => void {
    const set = watchers.get(sessionId) ?? new Set()
    watchers.set(sessionId, set.add(w))
    return () => {
      set.delete(w)
      if (set.size === 0 && watchers.get(sessionId) === set) watchers.delete(sessionId)
    }
  },
  /** The session ended. */
  forget(sessionId: string): void {
    known.delete(sessionId)
  }
}
