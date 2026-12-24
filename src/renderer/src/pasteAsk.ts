import { useSyncExternalStore } from 'react'

/** What the paste confirmation shows. */
export interface PasteRequest {
  /** Line breaks in the text: each one would run a command. */
  lines: number
  text: string
  /** Why the text looks dangerous, else null. */
  risk: string | null
  /** The terminal belongs to a production host (the warning cannot be muted). */
  production: boolean
  /** Broadcast is on: the text goes to every pane of the tab. */
  broadcast: boolean
}

export interface PasteAnswer {
  ok: boolean
  /** "Do not ask again" was ticked (only offered off production). */
  dontAsk: boolean
}

export type PendingPaste = PasteRequest & { id: number; answer(a: PasteAnswer): void }

let current: PendingPaste | null = null
let seq = 0
const subs = new Set<() => void>()
const notify = (): void => subs.forEach((f) => f())

/**
 * Asks before a multi-line or risky paste. One question at a time: a new paste while one is
 * open declines the older one, so a stale preview can never be confirmed.
 */
export function askPaste(r: PasteRequest): Promise<PasteAnswer> {
  current?.answer({ ok: false, dontAsk: false })
  return new Promise((resolve) => {
    const pending: PendingPaste = {
      ...r,
      id: ++seq,
      answer: (a) => {
        if (current !== pending) return
        current = null
        notify()
        resolve(a)
      }
    }
    current = pending
    notify()
  })
}

const subscribe = (f: () => void): (() => void) => {
  subs.add(f)
  return () => subs.delete(f)
}

/** The open paste question, or null. */
export const usePendingPaste = (): PendingPaste | null =>
  useSyncExternalStore(subscribe, () => current)
