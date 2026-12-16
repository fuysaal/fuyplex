import type { Locator } from '@playwright/test'

/**
 * Opens a folded group in Settings (its title button starts with `title`; the rest of
 * the button is the state summary). Does nothing when it is already open.
 */
export async function openGroup(scope: Locator, title: string): Promise<void> {
  const esc = title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  // Only group headers carry aria-expanded: the side list's "Import / Export" does not.
  const head = scope
    .locator('button[aria-expanded]')
    .filter({ hasText: new RegExp(`^\\s*${esc}`) })
    .first()
  if ((await head.getAttribute('aria-expanded')) === 'false') await head.click()
}
