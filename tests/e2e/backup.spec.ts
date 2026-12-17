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
import { openGroup } from '../helpers/settingsGroups'

let app: ElectronApplication
let page: Page
let tmp: string

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-e2e-backup-'))
  fs.mkdirSync(path.join(tmp, 'home', '.ssh'), { recursive: true })
  fs.mkdirSync(path.join(tmp, 'data'))
  fs.writeFileSync(
    path.join(tmp, 'data', 'settings.json'),
    JSON.stringify({ restoreSession: false })
  )
  fs.writeFileSync(
    path.join(tmp, 'home', '.ssh', 'config'),
    'Host bastion\n  HostName 10.9.9.1\n  User ops\n\nHost app\n  HostName app.internal\n  User deploy\n  ProxyJump bastion\n'
  )
  app = await electron.launch({
    args: ['.'],
    env: {
      ...process.env,
      FUYPLEX_USER_DATA: path.join(tmp, 'data'),
      FUYPLEX_E2E: '1',
      USERPROFILE: path.join(tmp, 'home'),
      // Linux / macOS read the home folder from HOME.
      ...(process.platform === 'win32' ? {} : { HOME: path.join(tmp, 'home') })
    }
  })
  page = await app.firstWindow()
  await waitForShell(page)
})

test.afterAll(async () => {
  await app?.close()
  fs.rmSync(tmp, { recursive: true, force: true })
})

const settings = (): ReturnType<Page['locator']> => page.getByRole('dialog', { name: 'Settings' })

/** Native file dialogs answer with `file` (Playwright cannot click them). */
async function answerDialogs(file: string): Promise<void> {
  await app.evaluate(({ dialog }, f) => {
    dialog.showSaveDialog = (async () => ({ canceled: false, filePath: f })) as never
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [f] })) as never
  }, file)
}

test('import ~/.ssh/config, export a sealed backup, restore it with passwords', async () => {
  await page.keyboard.press('ControlOrMeta+,')
  await settings().getByRole('button', { name: 'Import / Export' }).click()

  // 1. From ~/.ssh/config: two hosts, the jump host linked.
  await settings().getByRole('button', { name: 'From ~/.ssh/config' }).click()
  const pv = settings().getByRole('region', { name: 'Import preview' })
  await expect(pv).toContainText('OpenSSH config')
  await expect(pv).toContainText('Hosts and groups (2)')
  await pv.getByRole('button', { name: 'Import', exact: true }).click()
  await expect(settings().getByRole('status', { name: 'Import result' })).toContainText('2 added')
  const hosts = await page.evaluate(() => window.fuyplex.listHosts())
  const app1 = hosts.find((h) => h.name === 'app')!
  const bastion = hosts.find((h) => h.name === 'bastion')!
  expect(app1.jumpHostId).toBe(bastion.id)

  // 2. A saved password, then a backup sealed with a passphrase.
  await page.evaluate(
    (h: Record<string, unknown>) =>
      window.fuyplex.saveHost({ ...h, secret: 'S3cret-pw!' } as never),
    { ...app1 }
  )
  const file = path.join(tmp, 'backup.fuyplex')
  await answerDialogs(file)
  await openGroup(settings(), 'Export')
  await settings().getByLabel('Include saved passwords, encrypted with a passphrase').check()
  await settings().getByLabel('Passphrase', { exact: true }).fill('correct horse battery')
  await settings().getByLabel('Repeat passphrase').fill('correct horse battery')
  await settings().getByRole('button', { name: 'Export…' }).click()
  await expect(settings().getByText(/Keep the passphrase/)).toBeVisible()
  const text = fs.readFileSync(file, 'utf8')
  expect(JSON.parse(text).format).toBe('fuyplex-backup')
  expect(text).not.toContain('S3cret-pw!')

  // 3. Hosts gone (as on a new PC); the backup brings them back with the password.
  for (const h of await page.evaluate(() => window.fuyplex.listHosts()))
    await page.evaluate((id) => window.fuyplex.removeHost(id), h.id)
  await openGroup(settings(), 'Import')
  await settings().getByRole('button', { name: 'Choose file…' }).click()
  await expect(pv).toContainText('Fuyplex backup')
  await pv.getByLabel('Backup passphrase').fill('wrong passphrase')
  await pv.getByRole('button', { name: 'Import', exact: true }).click()
  await expect(settings().getByRole('alert')).toContainText('Wrong passphrase')
  expect(await page.evaluate(() => window.fuyplex.listHosts())).toHaveLength(0)
  await pv.getByLabel('Backup passphrase').fill('correct horse battery')
  await pv.getByRole('button', { name: 'Import', exact: true }).click()
  await expect(settings().getByRole('status', { name: 'Import result' })).toContainText('added')
  const back = await page.evaluate(() => window.fuyplex.listHosts())
  expect(back.map((h) => h.name).sort()).toEqual(['app', 'bastion'])
  const app2 = back.find((h) => h.name === 'app')!
  expect(app2.hasSecret).toBe(true)
  expect(app2.jumpHostId).toBe(back.find((h) => h.name === 'bastion')!.id)
  // The data before the import was kept aside.
  expect(fs.readdirSync(path.join(tmp, 'data', 'backups')).length).toBeGreaterThan(0)

  // 4. OpenSSH config export for other tools.
  const cfg = path.join(tmp, 'exported-config')
  await answerDialogs(cfg)
  await openGroup(settings(), 'Export')
  await settings().getByLabel('OpenSSH config').check()
  await settings().getByRole('button', { name: 'Export…' }).click()
  await expect(settings().getByText('Exported.', { exact: true })).toBeVisible()
  expect(fs.readFileSync(cfg, 'utf8')).toMatch(
    /Host app\n\s+HostName app.internal\n\s+User deploy\n\s+ProxyJump bastion/
  )
})

test('sync folder: save there, another device changes it, load it back', async () => {
  const folder = path.join(tmp, 'OneDrive')
  fs.mkdirSync(folder)
  await page.keyboard.press('Escape')
  await page.keyboard.press('ControlOrMeta+,')
  await settings().getByRole('button', { name: 'Import / Export' }).click()
  await openGroup(settings(), 'Export')
  await settings().getByLabel('Fuyplex backup (.fuyplex)').check()
  await answerDialogs(folder)
  await openGroup(settings(), 'Sync folder')
  await settings().getByRole('button', { name: 'Choose sync folder…' }).click()
  await expect(settings().getByLabel('Sync folder')).toContainText('nothing saved there yet')
  await settings().getByRole('button', { name: 'Save to sync folder' }).click()
  const file = path.join(folder, 'Fuyplex-sync.fuyplex')
  await expect.poll(() => fs.existsSync(file)).toBe(true)
  expect(JSON.parse(fs.readFileSync(file, 'utf8')).format).toBe('fuyplex-backup')
  await expect(settings().getByLabel('Sync folder')).toContainText('saved')
  await expect(settings().getByText(/changed on another device/)).toHaveCount(0)

  // Another PC writes the file later; this one sees it and loads it.
  for (const h of await page.evaluate(() => window.fuyplex.listHosts()))
    await page.evaluate((id) => window.fuyplex.removeHost(id), h.id)
  const later = new Date(Date.now() + 120_000)
  fs.utimesSync(file, later, later)
  // Reopening the pane reads the folder again.
  await settings().getByRole('button', { name: 'General' }).click()
  await settings().getByRole('button', { name: 'Import / Export' }).click()
  await expect(settings().getByText(/changed on another device/)).toBeVisible()
  await settings().getByRole('button', { name: 'Load from sync folder' }).click()
  const pv = settings().getByRole('region', { name: 'Import preview' })
  await expect(pv).toContainText('Sync folder')
  await pv.getByRole('button', { name: 'Import', exact: true }).click()
  await expect(settings().getByRole('status', { name: 'Import result' })).toContainText('added')
  expect((await page.evaluate(() => window.fuyplex.listHosts())).length).toBeGreaterThan(0)

  // The import result opened the Import group, which folded Sync folder.
  await openGroup(settings(), 'Sync folder')
  await settings().getByRole('button', { name: 'Stop syncing' }).click()
  await expect(settings().getByRole('button', { name: 'Choose sync folder…' })).toBeVisible()
})

test('other programs: an mRemoteNG file comes in, an Ansible inventory goes out', async () => {
  const xml = path.join(tmp, 'confCons.xml')
  fs.writeFileSync(
    xml,
    `<?xml version="1.0" encoding="utf-8"?>
<mrng:Connections xmlns:mrng="http://mremoteng.org" FullFileEncryption="false" ConfVersion="2.6">
  <Node Name="Lab" Type="Container">
    <Node Name="mr-web" Type="Connection" Hostname="10.9.0.5" Protocol="SSH2" Port="2201" Username="ops" />
    <Node Name="mr-dc" Type="Connection" Hostname="10.9.0.6" Protocol="RDP" Port="3389" Username="admin" />
  </Node>
</mrng:Connections>`
  )
  await page.keyboard.press('ControlOrMeta+,')
  await settings().getByRole('button', { name: 'Import / Export' }).click()
  await answerDialogs(xml)
  await openGroup(settings(), 'Import')
  await settings().getByRole('button', { name: 'Choose file…' }).click()
  const pv = settings().getByRole('region', { name: 'Import preview' })
  await expect(pv).toContainText('mRemoteNG')
  await pv.getByRole('button', { name: 'Import', exact: true }).click()
  await expect(settings().getByRole('status', { name: 'Import result' })).toContainText('2 added')
  const hosts = await page.evaluate(() => window.fuyplex.listHosts())
  expect(hosts.find((h) => h.name === 'mr-web')).toMatchObject({
    host: '10.9.0.5',
    port: 2201,
    username: 'ops',
    group: 'Lab',
    protocol: 'ssh'
  })
  expect(hosts.find((h) => h.name === 'mr-dc')?.protocol).toBe('rdp')

  const inv = path.join(tmp, 'inventory.ini')
  await answerDialogs(inv)
  await openGroup(settings(), 'Export')
  await settings().getByRole('radio', { name: 'Ansible inventory' }).check()
  await settings().getByRole('button', { name: 'Export…' }).click()
  await expect.poll(() => fs.existsSync(inv)).toBe(true)
  const text = fs.readFileSync(inv, 'utf8')
  expect(text).toContain('[lab]\nmr-web ansible_host=10.9.0.5 ansible_port=2201 ansible_user=ops')
  expect(text).not.toContain('mr-dc')
  await page.keyboard.press('Escape')
})

test('password-manager entries come back only when the user keeps them', async () => {
  for (const h of await page.evaluate(() => window.fuyplex.listHosts()))
    await page.evaluate((id) => window.fuyplex.removeHost(id), h.id)
  await page.evaluate(() =>
    window.fuyplex.saveHost({
      name: 'vaulted',
      host: 'v.lan',
      port: 22,
      username: 'ops',
      group: null,
      auth: 'password',
      keyPath: null,
      vault: { kind: 'bitwarden', item: 'v-lan' }
    } as never)
  )
  const file = path.join(tmp, 'vault.fuyplex')
  await answerDialogs(file)
  await page.keyboard.press('ControlOrMeta+,')
  await settings().getByRole('button', { name: 'Import / Export' }).click()
  await openGroup(settings(), 'Export')
  await settings().getByRole('radio', { name: 'Fuyplex backup (.fuyplex)' }).check()
  await settings().getByRole('button', { name: 'Export…' }).click()
  await expect.poll(() => fs.existsSync(file)).toBe(true)

  const pv = settings().getByRole('region', { name: 'Import preview' })
  const restore = async (keep: boolean): Promise<unknown> => {
    for (const h of await page.evaluate(() => window.fuyplex.listHosts()))
      await page.evaluate((id) => window.fuyplex.removeHost(id), h.id)
    await openGroup(settings(), 'Import')
    await settings().getByRole('button', { name: 'Choose file…' }).click()
    const box = pv.getByLabel(/Keep the password-manager entries \(1\)/)
    await expect(box).not.toBeChecked()
    if (keep) await box.check()
    await pv.getByRole('button', { name: 'Import', exact: true }).click()
    await expect(settings().getByRole('status', { name: 'Import result' })).toContainText('1 added')
    return (await page.evaluate(() => window.fuyplex.listHosts()))[0].vault
  }
  expect(await restore(false)).toBeNull()
  await expect(settings().getByText(/password-manager entry was left out/)).toBeVisible()
  expect(await restore(true)).toEqual({ kind: 'bitwarden', item: 'v-lan' })
  await page.keyboard.press('Escape')
})
