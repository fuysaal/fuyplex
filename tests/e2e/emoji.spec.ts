// Emoji made of several characters: drawn as one picture, and the cursor stays where the shell
// expects it.
import { _electron as electron, expect, test, type Page } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

test.skip(process.platform !== 'win32', 'checks the Windows console')

test('joined emoji are drawn as one and typing after them stays in place', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-e2e-emoji-'))
  fs.writeFileSync(path.join(tmp, 'settings.json'), JSON.stringify({ restoreSession: false }))
  const app = await electron.launch({
    args: ['.'],
    env: { ...process.env, FUYPLEX_USER_DATA: tmp, FUYPLEX_E2E: '1' }
  })
  try {
    const page: Page = await app.firstWindow()
    await page.waitForSelector('.tab-pane.active .xterm', { timeout: 10000 })
    const read = (): Promise<{ text: string; x: number }> =>
      page.evaluate(() => {
        const b = [...window.__fuyplexTerms!.values()][0].buffer.active
        const line = b.getLine(b.baseY + b.cursorY)!
        return { text: line.translateToString(true), x: b.cursorX }
      })
    await expect.poll(async () => (await read()).text, { timeout: 30000 }).toMatch(/[>$%]\s*$/)
    const shapes = ['👨‍👩‍👧‍👦', '👩‍💻', '🇹🇷', '👍🏽', '❤️', '🏳️‍🌈', '1️⃣', '😀', '🫨', '漢字', 'ğüş']
    await page.locator('.tab-pane.active .xterm').click()
    const start = (await read()).x
    for (const s of shapes) {
      await page.evaluate((t) => [...window.__fuyplexTerms!.values()][0].input(t), `'${s}'`)
      await expect.poll(async () => (await read()).text).toContain(`'${s}'`)
      const typed = await read()
      // The console says where the end of the line is.
      await page.keyboard.press('Home')
      await expect.poll(async () => (await read()).x).toBe(start)
      await page.keyboard.press('End')
      await expect.poll(async () => (await read()).x, { message: s }).toBe(typed.x)
      await page.keyboard.press('Enter')
      await expect.poll(async () => (await read()).x, { message: s }).toBe(start)
    }
    await page.waitForTimeout(400)
    await page.screenshot({ path: test.info().outputPath('joined.png') })
  } finally {
    await app.close()
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
  }
})
