import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { isSnapshot, leafIds, withFreshIds, type Snapshot } from '../../src/shared/snapshot'
import { fromSaved, takeSnapshot, toSaved } from '../../src/renderer/src/layout/saved'
import { SessionStore, WorkspaceStore } from '../../src/main/store/layouts'
import type { PaneSpec } from '../../src/renderer/src/useWorkspace'
import type { TabsState } from '../../src/renderer/src/layout/tabs'

let dir: string
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-layout-'))
})
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

const state: TabsState = {
  active: 't2',
  tabs: [
    {
      id: 't1',
      title: 'web (disconnected)',
      userTitle: false,
      zoomed: null,
      focused: 'b',
      root: {
        kind: 'split',
        dir: 'row',
        ratio: 0.5,
        a: { kind: 'leaf', id: 'a' },
        b: { kind: 'leaf', id: 'b' }
      }
    },
    {
      id: 't2',
      title: 'files — SFTP',
      userTitle: false,
      zoomed: null,
      focused: 'c',
      root: { kind: 'leaf', id: 'c' }
    },
    {
      id: 't3',
      title: 'live sftp',
      userTitle: false,
      zoomed: null,
      focused: 'd',
      root: { kind: 'leaf', id: 'd' }
    }
  ]
}
const specs = new Map<string, PaneSpec>([
  ['a', { kind: 'local', shell: 'wsl' }],
  ['b', { kind: 'ssh', spec: { hostId: 'h1' } }],
  ['c', { kind: 'sftp', source: { kind: 'ssh', hostId: 'h1' } }],
  ['d', { kind: 'sftp', source: { kind: 'session', sessionId: 's', title: 'x' } }]
])

test('a snapshot keeps layout, kinds and folders; live-connection panes are left out', () => {
  const snap = takeSnapshot(state, specs, (id) => (id === 'a' ? '/var/log' : null))
  expect(isSnapshot(snap)).toBe(true)
  expect(snap.tabs.map((t) => t.title)).toEqual(['web', 'files — SFTP'])
  expect(snap.active).toBe(1)
  expect(snap.panes.a).toEqual({ spec: { kind: 'local', shell: 'wsl' }, cwd: '/var/log' })
  expect(Object.keys(snap.panes).sort()).toEqual(['a', 'b', 'c'])
  expect(fromSaved({ spec: { kind: 'local', shell: 'wsl' }, cwd: '/var/log', run: 'ls' })).toEqual({
    kind: 'local',
    shell: 'wsl',
    startIn: '/var/log',
    run: 'ls'
  })
  // An unknown shell id falls back to the default shell.
  expect(fromSaved({ spec: { kind: 'local', shell: 'C:\\x.exe' } })).toEqual({ kind: 'local' })
  expect(fromSaved({ spec: { kind: 'local', shell: 'wsl:Debian' } })).toEqual({
    kind: 'local',
    shell: 'wsl:Debian'
  })
  expect(toSaved({ kind: 'logs' })).toEqual({ kind: 'logs' })
})

test('fresh ids: the same snapshot opens twice without clashing', () => {
  const snap = takeSnapshot(state, specs, () => null)
  let n = 0
  const a = withFreshIds(snap, () => `n${n++}`)
  const b = withFreshIds(snap, () => `n${n++}`)
  const ids = (s: Snapshot): string[] => s.tabs.flatMap((t) => leafIds(t.root))
  expect(ids(a).some((id) => ids(b).includes(id))).toBe(false)
  expect(isSnapshot(a)).toBe(true)
  expect(a.tabs[0].focused).toBe(ids(a)[1])
})

test('broken or hostile snapshots are refused', () => {
  const snap = takeSnapshot(state, specs, () => null)
  expect(isSnapshot({ ...snap, version: 2 })).toBe(false)
  expect(isSnapshot({ ...snap, panes: {} })).toBe(false)
  const bad = structuredClone(snap)
  bad.panes.a = { spec: { kind: 'exec', cmd: 'calc' } } as never
  expect(isSnapshot(bad)).toBe(false)
})

test('session and workspace files', () => {
  const s = new SessionStore(path.join(dir, 'session.json'))
  expect(s.load()).toBeNull()
  const snap = takeSnapshot(state, specs, () => null)
  s.save(snap)
  expect(s.load()).toEqual(snap)
  s.save(null)
  expect(fs.existsSync(path.join(dir, 'session.json'))).toBe(false)
  expect(() => s.save({ version: 1 })).toThrow('INVALID_ARGS')

  const w = new WorkspaceStore(path.join(dir, 'workspaces.json'))
  const ws = w.save({ name: ' Dev ', snapshot: snap })
  expect(ws.name).toBe('Dev')
  w.save({ id: ws.id, name: 'Dev 2', snapshot: snap })
  const again = new WorkspaceStore(path.join(dir, 'workspaces.json'))
  expect(again.list().map((x) => x.name)).toEqual(['Dev 2'])
  expect(() => again.save({ name: '', snapshot: snap })).toThrow('INVALID_ARGS')
  again.remove(ws.id)
  expect(again.list()).toEqual([])
})

test('the same session is not written to disk again', () => {
  const file = path.join(dir, 'session.json')
  const s = new SessionStore(file)
  const snap = takeSnapshot(state, specs, () => null)
  s.save(snap)
  const old = new Date(2020, 0, 1)
  fs.utimesSync(file, old, old)
  s.save(takeSnapshot(state, specs, () => null))
  expect(fs.statSync(file).mtimeMs).toBe(old.getTime())
  s.save({ ...snap, tabs: snap.tabs.slice(0, 1), active: 0 })
  expect(fs.statSync(file).mtimeMs).not.toBe(old.getTime())
  // A file removed by someone else is written again.
  fs.rmSync(file)
  s.save({ ...snap, tabs: snap.tabs.slice(0, 1), active: 0 })
  expect(fs.existsSync(file)).toBe(true)
})
