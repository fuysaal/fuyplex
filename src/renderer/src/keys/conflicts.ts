import type { Action } from '../../../shared/actions'

type Bindings = Record<string, Action>

/** The other action that already owns `chord`, or null when it is free or already ours. */
export function findConflict(bindings: Bindings, chord: string, action: Action): Action | null {
  if (!Object.hasOwn(bindings, chord)) return null
  const owner = bindings[chord]
  return owner === action ? null : owner
}

/** Chords bound to `action`, in map order. */
export const chordsOf = (bindings: Bindings, action: Action): string[] =>
  Object.keys(bindings).filter((c) => bindings[c] === action)

/**
 * Bind `chord` to `action`. `replacing` is a chord of the same action to swap out.
 * A chord owned by another action is taken over only when `steal` is true (user confirmed).
 */
export function bindChord(
  bindings: Bindings,
  action: Action,
  chord: string,
  opts: { replacing?: string | null; steal?: boolean } = {}
): Bindings {
  if (!opts.steal && findConflict(bindings, chord, action) !== null) return bindings
  const next = { ...bindings }
  if (opts.replacing) delete next[opts.replacing]
  next[chord] = action
  return next
}

export function unbindChord(bindings: Bindings, chord: string): Bindings {
  const next = { ...bindings }
  delete next[chord]
  return next
}
