import type { Locator } from '@playwright/test'

/**
 * Opens a folded group in Settings (its title button starts with `title`; the rest of
 * the button is the state summary). Does nothing when it is already open.
 * Returns once the page has stopped moving: a click on a row that still slides can press
 * on one row and release on another, and then nothing happens.
 */
export async function openGroup(scope: Locator, title: string): Promise<void> {
  const esc = title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  // Only group headers carry aria-expanded: the side list's "Import / Export" does not.
  const head = scope
    .locator('button[aria-expanded]')
    .filter({ hasText: new RegExp(`^\\s*${esc}`) })
    .first()
  if ((await head.getAttribute('aria-expanded')) !== 'false') return
  await head.click()
  await head.evaluate(async (el) => {
    const place = (): string => {
      const r = (el.closest('.set-section') ?? el).getBoundingClientRect()
      return `${r.top} ${r.bottom}`
    }
    // Longer than the 320 ms after which the group scrolls itself into view.
    const still = 400
    const start = performance.now()
    let last = place()
    let since = start
    while (performance.now() - since < still && performance.now() - start < 5000) {
      await new Promise((done) => requestAnimationFrame(done))
      const now = place()
      if (now !== last) {
        last = now
        since = performance.now()
      }
    }
  })
}
