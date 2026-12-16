/** How often saved hosts are opened, for the "most used" list of Ctrl+K. Kept on this PC. */
const KEY = 'fuyplex.hostUsage'
const HALF_LIFE_MS = 14 * 24 * 3600 * 1000
const MAX = 500

export type HostUsage = Record<string, { n: number; at: number }>

/** Opens count less as they age (half after two weeks), so the list follows current work. */
export const usageScore = (u: HostUsage, id: string, now: number): number =>
  Object.hasOwn(u, id) ? u[id].n * 0.5 ** (Math.max(0, now - u[id].at) / HALF_LIFE_MS) : 0

export function withUse(u: HostUsage, id: string, now: number): HostUsage {
  const next = { ...u, [id]: { n: usageScore(u, id, now) + 1, at: now } }
  const ids = Object.keys(next)
  if (ids.length <= MAX) return next
  const keep = ids.sort((a, b) => usageScore(next, b, now) - usageScore(next, a, now)).slice(0, MAX)
  return Object.fromEntries(keep.map((k) => [k, next[k]]))
}

export function readUsage(): HostUsage {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as unknown
    if (typeof v !== 'object' || v === null || Array.isArray(v)) return {}
    return Object.fromEntries(
      Object.entries(v as HostUsage).filter(
        ([, x]) => Number.isFinite(x?.n) && Number.isFinite(x?.at)
      )
    )
  } catch {
    return {}
  }
}

export function recordUse(id: string): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(withUse(readUsage(), id, Date.now())))
  } catch {
    /* storage full or off: the list then keeps the saved order */
  }
}
