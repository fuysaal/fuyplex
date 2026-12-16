import { beforeEach, expect, test, vi, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { WIN } from '../helpers/sh'

// A shell that really resolves on the host via the real `which` (pty's internal
// `which` ignores the mock below): cmd.exe on Windows, /bin/sh everywhere else.
const RESOLVABLE_SHELL = WIN ? 'cmd' : 'sh'

const handlers = new Map<string, (e: unknown, p: unknown) => unknown>()
let userData = ''
vi.mock('electron', () => ({
  app: { getPath: () => userData, getVersion: () => '9.9.9' },
  BrowserWindow: {},
  dialog: {},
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

import { registerIpc } from '../../src/main/ipc'
import { IPC } from '../../src/shared/ipc'

const base = { fontFamily: 'Consolas', fontSize: 14, theme: 'dark' as const }

beforeEach(() => {
  userData = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-ipc-'))
  handlers.clear()
  registerIpc({} as never)
})
afterEach(() => fs.rmSync(userData, { recursive: true, force: true }))

test('settings:save rejects an unresolvable shell with SHELL_NOT_FOUND', () => {
  const save = handlers.get(IPC.settingsSave)!
  expect(() => save({}, { ...base, shell: 'typo' })).toThrow('SHELL_NOT_FOUND')
  expect(fs.existsSync(path.join(userData, 'settings.json'))).toBe(false)
})

test('settings:save accepts null and resolvable shells', () => {
  const save = handlers.get(IPC.settingsSave)!
  expect(save({}, { ...base, shell: null })).toMatchObject({ shell: null })
  expect(save({}, { ...base, shell: RESOLVABLE_SHELL })).toMatchObject({ shell: RESOLVABLE_SHELL })
})

test('keybindings:open seeds a missing file with {}', async () => {
  await handlers.get(IPC.keybindingsOpen)!({}, undefined)
  expect(fs.readFileSync(path.join(userData, 'keybindings.json'), 'utf8').trim()).toBe('{}')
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

test('session:createLocal rejects unknown terminal types', () => {
  const create = handlers.get(IPC.createLocal)!
  // Ids are checked for shape here and against the installed terminals afterwards.
  expect(() => create({}, { cols: 80, rows: 24, shell: 'C:\\evil.exe' })).toThrow('INVALID_ARGS')
  expect(() => create({}, { cols: 80, rows: 24, shell: 'wsl:-d' })).toThrow('INVALID_ARGS')
})
