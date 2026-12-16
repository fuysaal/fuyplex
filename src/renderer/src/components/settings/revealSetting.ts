/** Event a closed settings section listens for to open itself. */
export const REVEAL_EVENT = 'fuyplex:reveal-section'

/**
 * Opens the closed section around `el` (search results land inside sections).
 * Returns true when one was opened, so the caller can wait for it to unfold.
 */
export function revealSetting(el: HTMLElement): boolean {
  const closed = el.closest<HTMLElement>('.set-section:not(.open)')
  if (!closed) return false
  closed.dispatchEvent(new CustomEvent(REVEAL_EVENT))
  return true
}

/** Event an open section listens for to fold itself (another one beside it opened). */
export const CLOSE_EVENT = 'fuyplex:close-section'

/** Folds the open sections next to `self`, so only one group is open at a time. */
export function closeSiblings(self: HTMLElement): void {
  const parent = self.parentElement
  if (!parent) return
  for (const s of parent.querySelectorAll<HTMLElement>(':scope > .set-section.open'))
    if (s !== self) s.dispatchEvent(new CustomEvent(CLOSE_EVENT))
}
