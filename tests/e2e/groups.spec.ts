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
import { waitForShell } from '../helpers/shellReady'
import { WIN } from '../helpers/sh'

let tmp: string
let app: ElectronApplication | null = null
let page: Page

async function launch(): Promise<void> {
  app = await electron.launch({
    args: ['.'],
    env: { ...process.env, FUYPLEX_USER_DATA: tmp, FUYPLEX_E2E: '1' }
  })
  page = await app.firstWindow()
  await waitForShell(page)
  await page.locator('.titlebar').getByRole('button', { name: 'Hosts' }).click()
  await expect(page.locator('.sidebar')).toBeVisible()
}

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-e2e-groups-'))
  await launch()
})

test.afterAll(async () => {
  await app?.close()
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
})

const sidebar = (): ReturnType<Page['locator']> => page.locator('.sidebar')
const group = (name: string): ReturnType<Page['locator']> =>
  sidebar().locator(`.host-group[data-group="${name}"]`)
const item = (name: string): ReturnType<Page['locator']> =>
  sidebar().locator('.host-item', { hasText: name })

async function addHost(fields: {
  type?: string
  name: string
  host: string
  user?: string
}): Promise<void> {
  await sidebar().getByRole('button', { name: 'New host' }).click()
  const d = page.getByRole('dialog', { name: 'New host' })
  if (fields.type) await d.getByLabel('Type').selectOption(fields.type)
  await d.getByLabel('Name', { exact: true }).fill(fields.name)
  await d.getByLabel('Host', { exact: true }).fill(fields.host)
  if (fields.user) await d.getByLabel(/^Username/).fill(fields.user)
  await d.getByRole('button', { name: 'Save' }).click()
  await expect(d).toHaveCount(0)
}

async function newGroup(name: string): Promise<void> {
  await sidebar().getByRole('button', { name: 'New group' }).click()
  await sidebar().getByLabel('Group name').fill(name)
  await sidebar().getByLabel('Group name').press('Enter')
  await expect(group(name)).toBeVisible()
}

test('empty groups persist; hosts move by drag and drop and by menu', async () => {
  await newGroup('Prod')
  await newGroup('Lab')
  await addHost({ name: 'web-1', host: 'web1.example', user: 'deploy' })
  await expect(group('Ungrouped').locator('.host-item')).toHaveCount(1)

  await item('web-1').dragTo(group('Prod').locator('.group-header'))
  await expect(group('Prod').locator('.host-item', { hasText: 'web-1' })).toBeVisible()
  await expect(group('Ungrouped')).toHaveCount(0)

  await item('web-1').click({ button: 'right' })
  await page.getByRole('menu').getByRole('button', { name: 'Lab' }).click()
  await expect(group('Lab').locator('.host-item', { hasText: 'web-1' })).toBeVisible()
  await expect(group('Prod').locator('.group-count')).toHaveText('0')

  await app!.close()
  await launch()
  await expect(group('Prod')).toBeVisible()
  await expect(group('Lab').locator('.host-item', { hasText: 'web-1' })).toBeVisible()
})

test('rename and delete a group; its hosts are kept', async () => {
  await group('Lab').locator('.group-header').click({ button: 'right' })
  await page.getByRole('menu').getByRole('button', { name: 'Rename group' }).click()
  await sidebar().getByLabel('Rename group').fill('Staging')
  await sidebar().getByLabel('Rename group').press('Enter')
  await expect(group('Staging').locator('.host-item', { hasText: 'web-1' })).toBeVisible()

  await group('Staging').locator('.group-header').click({ button: 'right' })
  await page.getByRole('menu').getByRole('button', { name: 'Delete group' }).click()
  await expect(group('Staging')).toHaveCount(0)
  await expect(group('Ungrouped').locator('.host-item', { hasText: 'web-1' })).toBeVisible()
})

test('rdp hosts are saved with their type and listed in the palette', async () => {
  test.skip(!WIN, 'Windows only: RDP uses mstsc')
  await addHost({ type: 'rdp', name: 'win-desk', host: 'desk.example' })
  await expect(item('win-desk').locator('.host-addr')).toHaveText('desk.example')
  await item('win-desk').click({ button: 'right' })
  await expect(page.getByRole('menu').getByRole('button', { name: 'Edit' })).toBeVisible()
  await page.keyboard.press('Escape')
  await item('win-desk').click({ button: 'right' })
  await page.getByRole('menu').getByRole('button', { name: 'Edit' }).click()
  const d = page.getByRole('dialog', { name: 'Edit host' })
  await expect(d.getByLabel('Type')).toHaveValue('rdp')
  await expect(d.getByLabel('Port', { exact: true })).toHaveValue('3389')
  await d.getByRole('button', { name: 'Cancel' }).click()

  await page.locator('.xterm').first().click()
  await page.keyboard.press('ControlOrMeta+k')
  const palette = page.locator('.palette')
  await expect(palette.getByText('web-1')).toBeVisible()
  // RDP hosts open Remote Desktop from the palette too.
  await expect(palette.getByText('win-desk')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.screenshot({ path: path.resolve('test-results/screens/groups.png') })
})
