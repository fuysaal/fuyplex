import { beforeEach, expect, test, vi, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const handlers = new Map<string, (e: unknown, p: unknown) => unknown>()
vi.mock('electron', () => ({
  app: { getPath: () => os.tmpdir(), getVersion: () => '9.9.9', getAppPath: () => process.cwd() },
  BrowserWindow: {},
  dialog: {},
  shell: { openPath: vi.fn(async () => '') },
  ipcMain: {
    handle: (ch: string, fn: (e: unknown, p: unknown) => unknown) => handlers.set(ch, fn),
    on: vi.fn()
  }
}))

import { registerIpc } from '../../src/main/ipc'
import { HostStore } from '../../src/main/store/hosts'
import { IPC, extractErrorCode } from '../../src/shared/ipc'

const cipher = {
  available: () => true,
  encrypt: (s: string) => Buffer.from(s),
  decrypt: (b: Buffer) => b.toString()
}
const ssh = {
  name: 'box',
  host: 'h',
  port: 22,
  username: 'u',
  group: null,
  auth: 'agent',
  keyPath: null
}

let store: HostStore
const call = (ch: string, p?: unknown): unknown => handlers.get(ch)!({}, p)

let dir: string
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-ipch-'))
  store = new HostStore(path.join(dir, 'hosts.json'), cipher)
  handlers.clear()
  registerIpc({ hosts: store, manager: { full: false } } as never)
})
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

test('hosts:save passes the protocol through and defaults to ssh', () => {
  expect(call(IPC.hostsSave, ssh)).toMatchObject({ protocol: 'ssh' })
  expect(
    call(IPC.hostsSave, { ...ssh, protocol: 'rdp', port: 3389, auth: 'interactive' })
  ).toMatchObject({ protocol: 'rdp' })
  expect(() => call(IPC.hostsSave, { ...ssh, protocol: 5 })).toThrow('INVALID_ARGS')
})

test('group channels create, rename, remove and move', () => {
  const h = call(IPC.hostsSave, ssh) as { id: string }
  expect(call(IPC.groupsAdd, { name: 'Prod' })).toBe('Prod')
  expect(call(IPC.groupsList)).toEqual(['Prod'])
  expect(call(IPC.hostsMove, { id: h.id, group: 'Prod' })).toMatchObject({ group: 'Prod' })
  call(IPC.groupsRename, { from: 'Prod', to: 'Live' })
  expect(store.list()[0].group).toBe('Live')
  call(IPC.groupsRemove, { name: 'Live' })
  expect(call(IPC.groupsList)).toEqual([])
  expect(store.list()[0].group).toBeNull()
  expect(() => call(IPC.groupsAdd, {})).toThrow('INVALID_ARGS')
  expect(() => call(IPC.hostsMove, { id: h.id })).toThrow('INVALID_ARGS')
  expect(() => call(IPC.groupsAdd, { name: ' ' })).toThrow('INVALID_GROUP')
})

test('an rdp host cannot be opened as an ssh session', async () => {
  const h = call(IPC.hostsSave, { ...ssh, protocol: 'rdp', port: 3389, auth: 'interactive' }) as {
    id: string
  }
  await expect(call(IPC.createSsh, { hostId: h.id, cols: 80, rows: 24 })).rejects.toThrow('NOT_SSH')
})

test('new error codes reach the renderer', () => {
  expect(extractErrorCode("Error invoking remote method 'x': Error: INVALID_GROUP")).toBe(
    'INVALID_GROUP'
  )
  expect(extractErrorCode("Error invoking remote method 'x': Error: NOT_SSH")).toBe('NOT_SSH')
})

test('rdp:open refuses ssh hosts', async () => {
  const h = call(IPC.hostsSave, ssh) as { id: string }
  await expect(handlers.get(IPC.rdpOpen)!({}, { hostId: h.id })).rejects.toThrow('NOT_RDP')
})
