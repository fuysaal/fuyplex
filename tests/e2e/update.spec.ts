import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page
} from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { WIN } from '../helpers/sh'

// Settings > Update checks a local installer; nothing is downloaded and nothing is installed here.
const VERSION = (JSON.parse(fs.readFileSync('package.json', 'utf8')) as { version: string }).version
const INSTALLER = path.resolve('dist', `Fuyplex-${VERSION}-setup.exe`)

let app: ElectronApplication
let page: Page
let tmp: string

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-e2e-'))
  app = await electron.launch({
    args: ['.'],
    env: { ...process.env, FUYPLEX_USER_DATA: tmp, FUYPLEX_E2E: '1' }
  })
  page = await app.firstWindow()
  await page.waitForSelector('.tab-pane.active .xterm')
})

test.afterAll(async () => {
  await app.close()
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
})

async function openUpdatePane(): Promise<ReturnType<Page['getByRole']>> {
  const s = page.getByRole('dialog', { name: 'Settings' })
  if (!(await s.isVisible()))
    await page.locator('.titlebar').getByRole('button', { name: 'Settings' }).click()
  await s.getByRole('button', { name: 'Update', exact: true }).click()
  await expect(s.getByRole('heading', { name: 'Update' })).toBeVisible()
  return s
}

async function pickFile(file: string): Promise<void> {
  await app.evaluate(({ dialog }, f) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [f] })) as never
  }, file)
}

test('update pane checks a chosen installer', async () => {
  test.skip(!fs.existsSync(INSTALLER), 'run npm run dist first')
  const s = await openUpdatePane()
  await expect(s.getByText(/only when you press Check for updates/)).toBeVisible()
  // No update server in this build: the button says so and asks nothing.
  await s.getByRole('button', { name: 'Check for updates' }).click()
  await expect(s.getByText(/No update server is set up/)).toBeVisible()
  await pickFile(INSTALLER)
  await s.getByRole('button', { name: 'Choose installer…' }).click()
  const card = s.getByLabel(`Installer Fuyplex-${VERSION}-setup.exe`).first()
  await expect(card).toBeVisible({ timeout: 60_000 })
  await expect(card.getByText('Same version')).toBeVisible()
  await expect(card.getByText(/^[0-9a-f]{64}$/)).toBeVisible()
  await expect(card.getByRole('button', { name: 'Reinstall this version' })).toBeVisible()
  // Unsigned: a second question shows the SHA-256; saying no installs nothing.
  const asked: string[] = []
  const onDialog = (d: import('@playwright/test').Dialog): void => {
    asked.push(d.message())
    void (asked.length === 1 ? d.accept() : d.dismiss())
  }
  page.on('dialog', onDialog)
  await card.getByRole('button', { name: 'Reinstall this version' }).click()
  await expect.poll(() => asked.length).toBe(2)
  page.off('dialog', onDialog)
  expect(asked[1]).toContain('not digitally signed')
  expect(asked[1]).toMatch(/[0-9a-f]{64}/)
  await expect(s.getByText(/Installing…/)).toHaveCount(0)
  expect(await page.evaluate(() => window.fuyplex.getVersion())).toBe(VERSION)
})

test('update pane refuses a file that is not Fuyplex', async () => {
  test.skip(!WIN, 'Windows only: setup.exe installers')
  const fake = path.join(tmp, 'Fuyplex-9.9.9-setup.exe')
  fs.copyFileSync(path.resolve('node_modules', 'electron', 'dist', 'electron.exe'), fake)
  await pickFile(fake)
  const s = await openUpdatePane()
  await s.getByRole('button', { name: 'Choose installer…' }).click()
  const card = s.getByLabel('Installer Fuyplex-9.9.9-setup.exe')
  await expect(card).toBeVisible({ timeout: 60_000 })
  await expect(card.getByText('The file does not say it is Fuyplex.')).toBeVisible()
  await expect(card.getByRole('button', { name: /Install|Reinstall/ })).toHaveCount(0)
})
