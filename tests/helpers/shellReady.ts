import { expect, type Page } from '@playwright/test'

/**
 * Waits until the first terminal shows its shell prompt. Keys typed before
 * that are lost (PowerShell 7 can take seconds to start under load), which
 * made tests fail now and then.
 */
export async function waitForShell(page: Page): Promise<void> {
  await page.waitForSelector('.tab-pane.active .xterm')
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          type T = {
            buffer: {
              active: {
                length: number
                getLine(i: number): { translateToString(t: boolean): string } | undefined
              }
            }
          }
          const terms = (window as unknown as { __fuyplexTerms?: Map<string, T> }).__fuyplexTerms
          const t = terms ? [...terms.values()][0] : undefined
          if (!t) return ''
          const b = t.buffer.active
          return Array.from(
            { length: b.length },
            (_, i) => b.getLine(i)?.translateToString(true) ?? ''
          ).join('\n')
        }),
      { timeout: 45000, message: 'the shell prompt did not appear' }
    )
    // PowerShell (PS C:\…>), cmd (C:\…>), bash/WSL ($ or #), Fuyplex's own prompt styles (%).
    .toMatch(/(PS [A-Za-z]:\\|[A-Za-z]:\\[^\n]*>|[$#%] ?$)/m)
}
