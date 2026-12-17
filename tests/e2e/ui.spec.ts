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

let app: ElectronApplication
let page: Page
let tmp: string

const host = (
  id: string,
  name: string,
  addr: string,
  group: string | null,
  protocol = 'ssh'
): object => ({
  id,
  protocol,
  name,
  host: addr,
  port: protocol === 'rdp' ? 3389 : protocol === 'telnet' ? 23 : 22,
  username: protocol === 'ssh' ? 'deploy' : '',
  group,
  auth: protocol === 'ssh' ? 'password' : 'interactive',
  keyPath: null,
  jumpHostId: null,
  forwards: [],
  hotkey: null,
  x11: false,
  serial: null
})

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-e2e-ui-'))
  fs.writeFileSync(path.join(tmp, 'settings.json'), JSON.stringify({ restoreSession: false }))
  fs.writeFileSync(
    path.join(tmp, 'hosts.json'),
    JSON.stringify({
      version: 2,
      groups: ['Production', 'Lab'],
      hosts: [
        host('1', 'web-01', '10.0.1.11', 'Production'),
        host('2', 'web-02', '10.0.1.12', 'Production'),
        host('3', 'db-primary', 'db.internal', 'Production'),
        host('4', 'switch-core', '192.168.1.2', 'Lab', 'telnet'),
        host('5', 'Windows jump', 'win-jump', null, 'rdp')
      ]
    })
  )
  app = await electron.launch({
    args: ['.'],
    env: { ...process.env, FUYPLEX_USER_DATA: tmp, FUYPLEX_E2E: '1' }
  })
  page = await app.firstWindow()
  await waitForShell(page)
})

test.afterAll(async () => {
  await app?.close()
  fs.rmSync(tmp, { recursive: true, force: true })
})

test('Ctrl+Shift+D resets the terminal', async () => {
  await page.locator('.tab-pane.active .xterm').first().click()
  await page.keyboard.press('ControlOrMeta+Shift+D')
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
          const terms = [
            ...(window as unknown as { __fuyplexTerms: Map<string, T> }).__fuyplexTerms.values()
          ]
          const b = terms[0].buffer.active
          return Array.from(
            { length: b.length },
            (_, i) => b.getLine(i)?.translateToString(true) ?? ''
          ).join('\n')
        }),
      { timeout: 5000 }
    )
    .toContain('terminal reset')
})

test('hosts panel: protocol tags, search, collapse all', async () => {
  await page.keyboard.press('ControlOrMeta+B')
  const side = page.getByRole('complementary', { name: 'Hosts' })
  await expect(side.locator('.host-item')).toHaveCount(5)
  await expect(side.locator('.proto-badge')).toHaveText(['TEL', 'SSH', 'SSH', 'SSH', 'RDP'])
  await side.getByLabel('Search hosts').fill('web')
  await expect(side.locator('.host-item')).toHaveCount(2)
  await side.getByLabel('Search hosts').fill('deploy@db')
  await expect(side.locator('.host-item')).toHaveCount(0)
  await expect(side.getByText(/No host matches/)).toBeVisible()
  await side.getByLabel('Search hosts').fill('rdp')
  await expect(side.locator('.host-item')).toHaveText([/Windows jump/])
  await side.getByLabel('Clear search').click()
  await side.getByRole('button', { name: 'Collapse all groups' }).click()
  await expect(side.locator('.host-item')).toHaveCount(0)
  await side.getByRole('button', { name: 'Expand all groups' }).click()
  await expect(side.locator('.host-item')).toHaveCount(5)
  // Row actions show on hover; SFTP only for SSH hosts.
  await side.locator('.host-item', { hasText: 'web-01' }).hover()
  await expect(side.getByRole('button', { name: 'Connect to web-01', exact: true })).toBeVisible()
  await expect(
    side.getByRole('button', { name: 'Open SFTP for web-01', exact: true })
  ).toBeVisible()
  await side.locator('.host-item', { hasText: 'Windows jump' }).hover()
  await expect(
    side.getByRole('button', { name: 'Connect to Windows jump', exact: true })
  ).toBeVisible()
  await expect(side.getByRole('button', { name: 'Open SFTP for Windows jump' })).toHaveCount(0)
})

test('terminal menu is grouped; More terminals lists installed and installable ones', async () => {
  test.skip(!WIN, 'Windows only: Windows shells and winget installs')
  await page.getByRole('button', { name: 'Choose terminal' }).click()
  const menu = page.getByRole('menu')
  await expect(menu.getByRole('group', { name: 'Windows' })).toContainText('Command Prompt')
  await menu.getByRole('menuitem', { name: 'More terminals…' }).click()
  const d = page.getByRole('dialog', { name: 'Terminals' })
  await expect(d.getByRole('button', { name: 'Open Command Prompt' })).toBeVisible()
  const shells = await page.evaluate(() => window.fuyplex.listShells())
  // Every installable terminal is either listed as installed or offered for install.
  for (const id of ['pwsh', 'gitbash', 'msys2', 'cygwin', 'nu']) {
    const s = shells.find((x) => x.id === id)
    if (s) await expect(d.getByRole('button', { name: `Open ${s.label}` })).toBeVisible()
    else await expect(d.getByRole('button', { name: /^Install / }).first()).toBeVisible()
  }
  // Install types the command but does not start it.
  const install = d.getByRole('button', { name: /^Install / }).first()
  if (await install.count()) {
    const tabs = await page.locator('.tab').count()
    await install.click()
    await expect(page.locator('.tab')).toHaveCount(tabs + 1)
    await expect(page.locator('.tab-title').last()).toHaveText(/^Install /)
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
            const terms = [
              ...(window as unknown as { __fuyplexTerms: Map<string, T> }).__fuyplexTerms.values()
            ]
            const b = terms[terms.length - 1].buffer.active
            return Array.from(
              { length: b.length },
              (_, i) => b.getLine(i)?.translateToString(true) ?? ''
            ).join('\n')
          }),
        { timeout: 15000 }
      )
      .toMatch(/> (winget install|wsl --install)[^\n]*$/m)
    await page.getByRole('button', { name: 'Choose terminal' }).click()
    await page.getByRole('menu').getByRole('menuitem', { name: 'More terminals…' }).click()
  }
  await d.getByRole('button', { name: 'Open Command Prompt' }).click()
  await expect(d).toHaveCount(0)
  await expect(page.locator('.tab-title').last()).toHaveText(/cmd|Command Prompt/i)
})

test('empty hosts panel offers New host and Import', async () => {
  for (const h of await page.evaluate(() => window.fuyplex.listHosts()))
    await page.evaluate((id) => window.fuyplex.removeHost(id), h.id)
  for (const g of await page.evaluate(() => window.fuyplex.listGroups()))
    await page.evaluate((name) => window.fuyplex.removeGroup(name), g)
  const side = page.getByRole('complementary', { name: 'Hosts' })
  const toggle = page.locator('.titlebar').getByRole('button', { name: 'Hosts' })
  // Closing and opening the panel reloads the list.
  if (await side.isVisible()) await toggle.click()
  await expect(side).toHaveCount(0)
  await toggle.click()
  await expect(side.getByText('No hosts yet')).toBeVisible()
  await side.getByRole('button', { name: /Import from PuTTY/ }).click()
  await expect(
    page.getByRole('dialog', { name: 'Settings' }).getByRole('heading', { name: 'Import / Export' })
  ).toBeVisible()
  await page.keyboard.press('Escape')
})

test('accent colour: a preset and a custom colour apply after Save', async () => {
  const fill = (): Promise<string> =>
    page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--accent-fill').trim()
    )
  const before = await fill()
  await page.keyboard.press('ControlOrMeta+,')
  const s = page.getByRole('dialog', { name: 'Settings' })
  await s.getByRole('button', { name: 'Appearance' }).click()
  await expect(s.getByRole('radio', { name: 'Steel' })).toHaveAttribute('aria-checked', 'true')
  await s.getByRole('radio', { name: 'Violet' }).click()
  await s.getByRole('button', { name: 'Save' }).click()
  await expect.poll(fill).not.toBe(before)
  await s.getByLabel('Custom accent colour').fill('#ff8800')
  await s.getByRole('button', { name: 'Save' }).click()
  expect((await page.evaluate(() => window.fuyplex.getSettings())).accent).toBe('#ff8800')
  await page.keyboard.press('Escape')
})

test('Terminals lists containers and pods, or says why it cannot', async () => {
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Choose terminal' }).click()
  await page.getByRole('menu').getByRole('menuitem', { name: 'More terminals…' }).click()
  const d = page.getByRole('dialog', { name: 'Terminals' })
  const c = d.getByRole('region', { name: 'Containers' })
  await expect(c).toBeVisible()
  await expect(c.getByText('Looking for containers…')).toHaveCount(0, { timeout: 40000 })
  const lists = await page.evaluate(() => window.fuyplex.containersList(null))
  if (!lists.docker.installed && !lists.k8s.installed)
    await expect(c).toContainText('Neither docker, podman nor kubectl was found')
  if (lists.docker.installed)
    await expect(c).toContainText(
      lists.docker.error ?? (lists.docker.items[0]?.name || 'No running containers.')
    )
  if (lists.k8s.installed)
    await expect(c).toContainText(
      lists.k8s.error ?? (lists.k8s.items[0]?.name || 'No running pods.')
    )
  // A target that would smuggle an option into docker is refused before anything starts.
  await expect(
    page.evaluate(() =>
      window.fuyplex.createContainer(
        { kind: 'docker', engine: 'docker', id: '--privileged', name: 'x' },
        80,
        24
      )
    )
  ).rejects.toThrow(/INVALID_ARGS/)
  await d.getByRole('button', { name: 'Done' }).click()
})
