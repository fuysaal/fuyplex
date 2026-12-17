// Settings > About: the local error report.
import { _electron as electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { waitForShell } from '../helpers/shellReady'

async function run(
  errorReports: boolean
): Promise<{ text: string; file: boolean; secret: boolean }> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-e2e-errors-'))
  fs.writeFileSync(
    path.join(tmp, 'settings.json'),
    JSON.stringify({ restoreSession: false, errorReports })
  )
  const app = await electron.launch({
    args: ['.'],
    env: { ...process.env, FUYPLEX_USER_DATA: tmp, FUYPLEX_E2E: '1' }
  })
  try {
    const page = await app.firstWindow()
    await waitForShell(page)
    // An error in the window, with a secret in its message.
    await page.evaluate(() => {
      setTimeout(() => {
        throw new Error('e2e boom https://ops:hunter2@db.example/')
      })
    })
    await page.waitForTimeout(300)
    await page.keyboard.press('ControlOrMeta+,')
    const s = page.getByRole('dialog', { name: 'Settings' })
    await s.getByRole('button', { name: 'About', exact: true }).click()
    const section = s.getByRole('region', { name: 'Error report' })
    await expect(section).toBeVisible()
    const f = path.join(tmp, 'errors', 'errors.log')
    const content = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : ''
    return {
      text: (await section.textContent()) ?? '',
      file: content.includes('e2e boom'),
      secret: content.includes('hunter2')
    }
  } finally {
    await app.close()
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
  }
}

test('a window error is kept locally, without its secret', async () => {
  const r = await run(true)
  expect(r.text).toContain('1 error recorded')
  expect(r.file).toBe(true)
  expect(r.secret).toBe(false)
})

test('nothing is kept while the report is turned off', async () => {
  const r = await run(false)
  expect(r.text).toContain('No errors recorded')
  expect(r.text).toContain('Recording is off')
  expect(r.file).toBe(false)
})
