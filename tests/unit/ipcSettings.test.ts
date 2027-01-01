import { beforeEach, expect, test, vi, afterEach } from 'vitest'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { WIN } from '../helpers/sh'

// A shell that really resolves on the host via the real `which` (pty's internal
// `which` ignores the mock below): cmd.exe on Windows, /bin/sh everywhere else.
const RESOLVABLE_SHELL = WIN ? 'cmd' : 'sh'

const handlers = new Map<string, (e: unknown, p: unknown) => unknown>()
let userData = ''
let importFile = ''
vi.mock('electron', () => ({
  app: { getPath: () => userData, getVersion: () => '9.9.9', getAppPath: () => process.cwd() },
  BrowserWindow: { fromWebContents: () => null, getFocusedWindow: () => null },
  dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [importFile] }) },
  shell: { openPath: vi.fn(async () => '') },
  ipcMain: {
    handle: (ch: string, fn: (e: unknown, p: unknown) => unknown) => handlers.set(ch, fn),
    on: vi.fn()
  }
}))
vi.mock('../../src/main/sessions/pty', async (orig) => ({
  ...(await orig<typeof import('../../src/main/sessions/pty')>()),
  which: (n: string) => n === 'cmd'
}))

import { closeListeners, registerIpc } from '../../src/main/ipc'
import { registerPasswordManagerIpc } from '../../src/main/pwmanager/ipc'
import { setPolicyForTest } from '../../src/main/policy'
import { IPC } from '../../src/shared/ipc'
import { SnippetStore } from '../../src/main/store/snippets'
import { DEFAULT_SETTINGS } from '../../src/shared/settingsDefaults'

const base = { fontFamily: 'Consolas', fontSize: 14, theme: 'dark' as const }

beforeEach(() => {
  userData = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-ipc-'))
  handlers.clear()
  registerIpc({} as never)
})
afterEach(() => fs.rmSync(userData, { recursive: true, force: true }))

test('settings:save rejects an unresolvable shell with SHELL_NOT_FOUND', async () => {
  const save = handlers.get(IPC.settingsSave)!
  await expect(save({}, { ...base, shell: 'typo' })).rejects.toThrow('SHELL_NOT_FOUND')
  expect(fs.existsSync(path.join(userData, 'settings.json'))).toBe(false)
})

test('settings:save accepts null and resolvable shells', async () => {
  const save = handlers.get(IPC.settingsSave)!
  expect(await save({}, { ...base, shell: null })).toMatchObject({ shell: null })
  expect(await save({}, { ...base, shell: RESOLVABLE_SHELL })).toMatchObject({
    shell: RESOLVABLE_SHELL
  })
})

test('keybindings:open seeds a missing file with {}', async () => {
  await handlers.get(IPC.keybindingsOpen)!({}, undefined)
  expect(fs.readFileSync(path.join(userData, 'keybindings.json'), 'utf8').trim()).toBe('{}')
})

test('settings:openFile writes a missing file in full and keeps an existing one', async () => {
  const f = path.join(userData, 'settings.json')
  fs.rmSync(f, { force: true })
  await handlers.get(IPC.settingsOpenFile)!({}, undefined)
  expect(JSON.parse(fs.readFileSync(f, 'utf8'))).toMatchObject({
    fontSize: 14,
    screenReader: false
  })
  fs.writeFileSync(f, '{"fontSize":20}')
  await handlers.get(IPC.settingsOpenFile)!({}, undefined)
  expect(fs.readFileSync(f, 'utf8')).toBe('{"fontSize":20}')
})

test('settings:openFile does not write policy values as choices of the user', async () => {
  setPolicyForTest({ requireLock: true, sessionLogFolder: 'D:\\Logs' })
  await handlers.get(IPC.settingsOpenFile)!({}, undefined)
  setPolicyForTest(null)
  const file = fs.readFileSync(path.join(userData, 'settings.json'), 'utf8')
  expect(JSON.parse(file)).toEqual(JSON.parse(JSON.stringify(DEFAULT_SETTINGS)))
})

test('keybindings:save writes the diff and returns the merged map', () => {
  const save = handlers.get(IPC.keybindingsSave)!
  const merged = save({}, { 'ctrl+t': null, 'ctrl+d': 'pane.splitRight' }) as Record<string, string>
  expect(merged['ctrl+t']).toBeUndefined()
  expect(merged['ctrl+d']).toBe('pane.splitRight')
  expect(merged['ctrl+w']).toBe('pane.close')
  const file = fs.readFileSync(path.join(userData, 'keybindings.json'), 'utf8')
  expect(JSON.parse(file)).toEqual({ 'ctrl+t': null, 'ctrl+d': 'pane.splitRight' })
  expect(file).toBe(JSON.stringify({ 'ctrl+t': null, 'ctrl+d': 'pane.splitRight' }, null, 2))
})

test('keybindings:save rejects bad input with INVALID_ARGS', () => {
  const save = handlers.get(IPC.keybindingsSave)!
  const bad: unknown[] = [
    null,
    [],
    'x',
    { 'ctrl+d': 'nope' },
    { 'ctrl+d': 5 },
    { 'Ctrl+D': 'tab.new' },
    { 'shift+ctrl+d': 'tab.new' },
    { '': 'tab.new' },
    Object.fromEntries([['ctrl+__proto__', 'tab.new']]),
    Object.fromEntries([['ctrl+constructor', 'tab.new']]),
    { 'ctrl+': 'tab.new' },
    Object.fromEntries(Array.from({ length: 501 }, (_, i) => [`ctrl+f${i}`, null]))
  ]
  for (const p of bad) expect(() => save({}, p)).toThrow('INVALID_ARGS')
  expect(fs.existsSync(path.join(userData, 'keybindings.json'))).toBe(false)
})

test('app:version returns the app version', () => {
  expect(handlers.get(IPC.appVersion)!({}, undefined)).toBe('9.9.9')
})

test('session:createLocal rejects unknown terminal types', async () => {
  const create = handlers.get(IPC.createLocal)!
  // Ids are checked for shape here and against the installed terminals afterwards.
  await expect(create({}, { cols: 80, rows: 24, shell: 'C:\\evil.exe' })).rejects.toThrow(
    'INVALID_ARGS'
  )
  await expect(create({}, { cols: 80, rows: 24, shell: 'wsl:-d' })).rejects.toThrow('INVALID_ARGS')
})

test('a switched-off feature is refused by the main process too, not only hidden', async () => {
  const save = handlers.get(IPC.settingsSave)!
  await save({}, { ...base, shell: null, containersEnabled: false, sftpEnabled: false })
  expect(await handlers.get(IPC.containersList)!({}, {})).toMatchObject({
    docker: { installed: false, items: [] },
    k8s: { installed: false }
  })
  const target = { kind: 'docker', engine: 'docker', id: 'a'.repeat(12), name: 'web' }
  const open = async (): Promise<unknown> =>
    handlers.get(IPC.createContainer)!({}, { target, cols: 80, rows: 24 })
  await expect(open()).rejects.toThrow('FEATURE_OFF')
  handlers.clear()
  registerIpc({ sftp: {} } as never)
  const sftp = async (): Promise<unknown> => handlers.get(IPC.sftpOpen)!({}, { hostId: 'h1' })
  await expect(sftp()).rejects.toThrow('FEATURE_OFF')
})

const freePort = (): Promise<number> =>
  new Promise((resolve) => {
    const s = net.createServer()
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as net.AddressInfo
      s.close(() => resolve(port))
    })
  })
const openPorts = (): unknown =>
  (handlers.get(IPC.listenerList)!({}, undefined) as { ports: unknown }).ports

test('switching the listener off closes its open ports', async () => {
  const save = handlers.get(IPC.settingsSave)!
  await save({}, { ...base, shell: null, listenerEnabled: true })
  const port = await freePort()
  await handlers.get(IPC.listenerStart)!({}, { port, bind: '127.0.0.1' })
  try {
    await save({}, { ...base, shell: null, listenerEnabled: true, fontSize: 15 })
    expect(openPorts()).toEqual([{ port, bind: '127.0.0.1' }])
    await save({}, { ...base, shell: null, listenerEnabled: false })
    expect(openPorts()).toEqual([])
  } finally {
    closeListeners()
  }
})

test('settings from a backup switch the listener off as well', async () => {
  handlers.clear()
  const none = { list: () => [], listGroups: () => [] }
  registerIpc({ hosts: none, snippets: none, workspaces: none, knownHosts: none } as never)
  await handlers.get(IPC.settingsSave)!({}, { ...base, shell: null, listenerEnabled: true })
  const port = await freePort()
  await handlers.get(IPC.listenerStart)!({}, { port, bind: '127.0.0.1' })
  try {
    importFile = path.join(userData, 'other-pc.fuyplex')
    const settings = { ...DEFAULT_SETTINGS, listenerEnabled: false }
    fs.writeFileSync(
      importFile,
      JSON.stringify({ format: 'fuyplex-backup', version: 1, created: '', app: '', settings })
    )
    const pv = (await handlers.get(IPC.backupRead)!({}, { source: 'file' })) as { token: string }
    await handlers.get(IPC.backupApply)!(
      {},
      { token: pv.token, sections: ['settings'], duplicates: 'skip', passphrase: null }
    )
    expect(openPorts()).toEqual([])
  } finally {
    closeListeners()
  }
}, 20000)

test('password managers that are switched off are not started', async () => {
  const managers = { fetch: vi.fn(async () => 'pw'), items: vi.fn(async () => []) }
  let on = false
  registerPasswordManagerIpc({ handle: (ch: string, fn: never) => handlers.set(ch, fn) } as never, {
    managers: managers as never,
    agentKind: () => 'auto',
    enabled: () => on
  })
  const ref = { kind: 'bitwarden', item: 'web' }
  const off = { ok: false, error: expect.stringContaining('turned off') }
  expect(await handlers.get(IPC.pwmTest)!({}, ref)).toEqual(off)
  expect(await handlers.get(IPC.pwmItems)!({}, ref)).toEqual(off)
  expect(managers.fetch).not.toHaveBeenCalled()
  expect(managers.items).not.toHaveBeenCalled()
  on = true
  expect(await handlers.get(IPC.pwmTest)!({}, ref)).toEqual({ ok: true, length: 2 })
  expect(await handlers.get(IPC.pwmItems)!({}, ref)).toEqual({ ok: true, items: [] })
})

test('snippets:save retains macro and button bar through IPC, edit and restart', () => {
  const file = path.join(userData, 'snippets.json')
  const snippets = new SnippetStore(file)
  handlers.clear()
  registerIpc({ snippets } as never)
  const save = handlers.get(IPC.snippetsSave)!
  const input = { name: 'Two steps', command: 'echo ready\nwait: ready', run: false }
  const saved = save({}, { ...input, bar: true, macro: true, unused: 'ignored' }) as {
    id: string
  }
  expect(saved).toMatchObject({ ...input, bar: true, macro: true })
  expect(saved).not.toHaveProperty('unused')
  expect(new SnippetStore(file).list()).toEqual([saved])
  expect(handlers.get(IPC.snippetsList)!({}, undefined)).toEqual([saved])
  const plain = save(
    {},
    { id: saved.id, ...input, command: 'echo ready', bar: false, macro: false }
  )
  expect(plain).not.toHaveProperty('bar')
  expect(plain).not.toHaveProperty('macro')
  expect(new SnippetStore(file).list()).toEqual([plain])
  const oldClient = save({}, { name: 'Legacy', command: 'echo legacy', run: true })
  expect(oldClient).not.toHaveProperty('bar')
  expect(oldClient).not.toHaveProperty('macro')
})

test('snippets:save rejects invalid flags and invalid macro without changing the file', () => {
  const file = path.join(userData, 'snippets.json')
  const snippets = new SnippetStore(file)
  handlers.clear()
  registerIpc({ snippets } as never)
  const save = handlers.get(IPC.snippetsSave)!
  const input = { name: 'Valid', command: 'echo ok', run: false }
  const saved = save({}, input) as { id: string }
  const before = fs.readFileSync(file, 'utf8')
  for (const bad of [
    { bar: 'true' },
    { bar: 1 },
    { bar: null },
    { macro: 'false' },
    { macro: 1 },
    { macro: null },
    { macro: true, command: 'wait:' },
    { name: 42 }
  ]) {
    expect(() => save({}, { ...input, id: saved.id, ...bad })).toThrow('INVALID_ARGS')
    expect(fs.readFileSync(file, 'utf8')).toBe(before)
  }
})
