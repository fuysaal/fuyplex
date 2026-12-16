/**
 * Routes session:data / session:exit events to the pane that owns the session id.
 * Events for ids not yet registered (createSsh reply still in flight) are buffered
 * and flushed on register; buffers idle for more than 5 s are dropped.
 */
export interface SessionHandlers {
  data(chunk: string): void
  exit(code: number | null): void
}

type Event = { kind: 'data'; data: string } | { kind: 'exit'; code: number | null }

const MAX_AGE_MS = 5000
const handlers = new Map<string, SessionHandlers>()
const pending = new Map<string, { at: number; events: Event[] }>()
let subscribed = false

function prune(now: number): void {
  for (const [id, p] of pending) if (now - p.at > MAX_AGE_MS) pending.delete(id)
}

function dispatch(h: SessionHandlers, e: Event): void {
  if (e.kind === 'data') h.data(e.data)
  else h.exit(e.code)
}

function route(id: string, e: Event): void {
  const h = handlers.get(id)
  if (h) return dispatch(h, e)
  const now = Date.now()
  prune(now)
  const p = pending.get(id)
  if (p) {
    p.events.push(e)
    p.at = now // age = time since the last event
  } else pending.set(id, { at: now, events: [e] })
}

function ensureSubscribed(): void {
  if (subscribed) return
  subscribed = true
  window.fuyplex.onData((id, data) => route(id, { kind: 'data', data }))
  window.fuyplex.onExit((id, code) => route(id, { kind: 'exit', code }))
}

export function registerSession(id: string, h: SessionHandlers): () => void {
  ensureSubscribed()
  handlers.set(id, h)
  const p = pending.get(id)
  pending.delete(id)
  if (p && Date.now() - p.at <= MAX_AGE_MS) for (const e of p.events) dispatch(h, e)
  return () => {
    if (handlers.get(id) === h) handlers.delete(id)
  }
}
