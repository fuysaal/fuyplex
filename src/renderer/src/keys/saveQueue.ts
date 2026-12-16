import { diffBindings, type Action } from '../../../shared/actions'

type Bindings = Record<string, Action>
export type Updater = (b: Bindings) => Bindings

interface Options {
  initial: Bindings
  /** Persist a diff; resolves to the merged effective map (main is authoritative). */
  save(diff: Record<string, Action | null>): Promise<Bindings>
  /** Optimistic view (confirmed map + pending edits) changed. */
  onView(b: Bindings): void
  /** Queue drained; `confirmed` is the last map main acknowledged. */
  onIdle(confirmed: Bindings): void
  /** A save failed; its edit was dropped. */
  onError(): void
}

/**
 * Serialises keybinding saves. Edits are relative updaters applied to the last confirmed map at
 * send time, so a failed save drops only its own edit and never clobbers a later one.
 */
export function createSaveQueue(o: Options): {
  apply(u: Updater): void
  view(): Bindings
  idle(): boolean
  sync(b: Bindings): void
} {
  let confirmed = o.initial
  const pending: Updater[] = []
  let running = false
  const view = (): Bindings => pending.reduce((b, u) => u(b), confirmed)

  async function pump(): Promise<void> {
    if (running) return
    running = true
    while (pending.length > 0) {
      try {
        confirmed = await o.save(diffBindings(pending[0](confirmed)))
      } catch {
        o.onError()
      }
      pending.shift()
      o.onView(view())
    }
    running = false
    o.onIdle(confirmed)
  }

  return {
    apply(u) {
      pending.push(u)
      o.onView(view())
      void pump()
    },
    view,
    idle: () => pending.length === 0,
    sync(b) {
      if (pending.length > 0) return
      confirmed = b
      o.onView(b)
    }
  }
}
