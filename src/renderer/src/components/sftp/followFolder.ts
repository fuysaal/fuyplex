export interface FollowDeps<T> {
  /** The folder the terminal is in; null when it cannot be told. */
  ask(): Promise<string | null> | string | null
  /** Null when the folder cannot be read. */
  list(path: string): Promise<T | null>
  /** The folder the panel shows. */
  here(): string
  show(path: string, entries: T): void
  /** Folder the terminal was last seen in: the panel moves only when this changes. */
  seen: { current: string | null }
}

/** Takes a file panel to the folder its terminal is in, each time `go` is called. */
export function followFolder<T>(d: FollowDeps<T>): { go(): Promise<void>; stop(): void } {
  let asked = 0
  let loading: { path: string; from: string; was: string | null } | null = null
  let stopped = false
  return {
    async go() {
      const mine = ++asked
      const path = await d.ask()
      if (stopped || mine !== asked || !path?.startsWith('/')) return
      // Also while that folder is still being read: asking again must not lose it.
      if (path === d.seen.current) return
      const from = d.here()
      const load = { path, from, was: d.seen.current }
      d.seen.current = path
      loading = path === from ? null : load
      if (path === from) return
      const entries = await d.list(path)
      if (stopped || loading !== load) return
      loading = null
      // Not readable for the login user (a root terminal): the panel stays where it is.
      if (entries !== null && d.here() === from) d.show(path, entries)
    },
    stop() {
      stopped = true
      // Cut off before it was shown: the next follower goes there.
      if (loading && d.here() === loading.from) d.seen.current = loading.was
    }
  }
}
