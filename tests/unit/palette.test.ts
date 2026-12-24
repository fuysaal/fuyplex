import { DEFAULT_SETTINGS } from '../../src/shared/settingsDefaults'
import { buildRows, initialIndex, parseSlash } from '../../src/renderer/src/components/paletteRows'
import { usageScore, withUse, type HostUsage } from '../../src/renderer/src/hostUsage'
import type { Host, Snippet } from '../../src/shared/types'

const mk = (id: string, name: string, host = name): Host =>
  ({
    id,
    protocol: 'ssh',
    name,
    host,
    port: 22,
    username: 'deploy',
    group: null,
    auth: 'agent',
    keyPath: null,
    hasSecret: false,
    elevate: null,
    hasRootSecret: false
  }) as Host
const host = mk('h1', 'web-1', 'web1')
const many = Array.from({ length: 20 }, (_, i) => mk(`h${i}`, `web-${i}`))
const snip: Snippet = { id: 's1', name: 'Listening ports', command: 'ss -tulpn', run: true }
const docker = {
  installed: true,
  error: null,
  engine: 'docker' as const,
  items: [
    { id: 'a'.repeat(12), name: 'web', image: 'nginx:1', status: 'Up' },
    { id: 'b'.repeat(12), name: 'db', image: 'postgres:17', status: 'Up' }
  ]
}
const keys = (q: string, d: Partial<Parameters<typeof buildRows>[1]> = {}): string[] =>
  buildRows(q, { hosts: [host], snippets: [snip], docker, ...d }).map((r) => r.key)

const DAY = 24 * 3600 * 1000

test('nothing typed: the five most used hosts, no snippets or containers', () => {
  let usage: HostUsage = {}
  for (const id of ['h7', 'h7', 'h7', 'h3', 'h3', 'h9']) usage = withUse(usage, id, 1000)
  expect(keys('', { hosts: many, usage, now: 1000 })).toEqual(['h7', 'h3', 'h9', 'h0', 'h1'])
  expect(keys('')).toEqual(['h1'])
})

test('old use fades, so a host used now passes one used a lot months ago', () => {
  let u: HostUsage = {}
  for (let i = 0; i < 10; i++) u = withUse(u, 'old', 0)
  u = withUse(u, 'new', 90 * DAY)
  expect(usageScore(u, 'new', 90 * DAY)).toBeGreaterThan(usageScore(u, 'old', 90 * DAY))
  expect(usageScore(u, 'constructor', 0)).toBe(0)
})

test('no hosts yet: "New host" first', () => {
  expect(keys('', { hosts: [] })[0]).toBe('action:host.new')
})

test('typing a container name finds it and Enter takes it', () => {
  const rows = buildRows('web', { hosts: many, docker })
  expect(rows[0].key).toBe('target')
  // The exact name comes before the twenty similar hosts.
  expect(rows[initialIndex('web', rows)]).toMatchObject({
    label: 'web',
    choice: { container: { kind: 'docker', engine: 'docker', id: 'a'.repeat(12), name: 'web' } }
  })
  expect(initialIndex('root@web', rows)).toBe(0)
})

test('/docker lists containers only, and searches name and image', () => {
  expect(keys('/docker')).toEqual(['docker:' + 'a'.repeat(12), 'docker:' + 'b'.repeat(12)])
  expect(keys('/docker postgres')).toEqual(['docker:' + 'b'.repeat(12)])
  expect(keys('/docker', { docker: null })).toEqual([])
})

test('/k8s lists one row per container of a pod', () => {
  const k8s = {
    installed: true,
    error: null,
    contexts: ['dev'],
    context: 'dev',
    items: [
      { namespace: 'default', name: 'api', containers: ['app', 'proxy'], phase: 'Running' },
      { namespace: 'default', name: 'one', containers: ['x'], phase: 'Running' }
    ]
  }
  const rows = buildRows('/k8s', { hosts: [], k8s })
  expect(rows.map((r) => r.label)).toEqual(['api / app', 'api / proxy', 'one'])
  expect(rows[2].choice).toEqual({
    container: { kind: 'k8s', context: 'dev', namespace: 'default', pod: 'one', container: null }
  })
})

test('/help lists every command, list and settings section, and can be searched', () => {
  const all = keys('/help', { panes: ['General', 'Security'] })
  for (const k of ['slash:docker', 'slash:hosts', 'action:tunnels.open', 'pane:Security'])
    expect(all).toContain(k)
  expect(all.length).toBeGreaterThan(50)
  expect(new Set(all).size).toBe(all.length)
  const some = keys('/help tunnel', { panes: ['General'] })
  expect(some).toContain('action:tunnels.open')
  expect(some).not.toContain('pane:General')
})

test('headings of /help are not repeated', () => {
  const s = buildRows('/help', { hosts: [], panes: ['General'] }).map((r) => r.section)
  const heads = s.filter((x, i) => x !== s[i - 1])
  expect(new Set(heads).size).toBe(heads.length)
})

test('a slash command being typed is offered; lists are not cut off', () => {
  expect(parseSlash('/do')).toEqual({ id: null, rest: 'do' })
  expect(keys('/doc')[0]).toBe('slash:docker')
  expect(keys('/')).toHaveLength(7)
  expect(keys('/hosts', { hosts: many })).toHaveLength(20)
  expect(keys('/snippets')).toEqual(['snippet:s1'])
})

test('typing finds snippets by command and commands by name with their shortcut', () => {
  // "tulpn" could also be a server name, so "Connect: tulpn" comes first.
  expect(keys('tulpn').slice(0, 2)).toEqual(['target', 'snippet:s1'])
  const cmd = buildRows('split right', {
    hosts: [],
    bindings: { 'ctrl+shift+arrowright': 'pane.splitRight' }
  })
  expect(cmd[0]).toMatchObject({ key: 'action:pane.splitRight', detail: 'Ctrl+Shift+→' })
})

test('">" searches commands only', () => {
  expect(keys('>web').every((k) => k.startsWith('action:'))).toBe(true)
})

test('switched-off features leave Ctrl+K: no containers, no snippets', () => {
  const off = { ...DEFAULT_SETTINGS, containersEnabled: false, snippetsEnabled: false }
  expect(keys('web').some((k) => k.includes('a'.repeat(12)))).toBe(true)
  expect(keys('web', { features: off }).some((k) => k.includes('a'.repeat(12)))).toBe(false)
  const on = keys('listening')
  expect(on.length).toBeGreaterThan(keys('listening', { features: off }).length)
})

test('a setting that its page does not show now is not offered', () => {
  const find = (aiEnabled: boolean): boolean =>
    keys('/settings ollama port', {
      panes: ['Features'],
      features: { ...DEFAULT_SETTINGS, aiEnabled }
    }).includes('setting:Features/Ollama port')
  expect(find(true)).toBe(true)
  expect(find(false)).toBe(false)
})
