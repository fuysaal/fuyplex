import { fuzzyScore } from './fuzzy'
import type { Workspace } from '../../../shared/snapshot'
import { parseTarget } from '../../../shared/target'
import type { ContainerLists, ContainerTarget } from '../../../shared/containers'
import type { Host, Snippet } from '../../../shared/types'
import type { Action, ActionDef } from '../../../shared/actions'
import {
  visibleActions,
  type FeatureKey,
  type FeatureSettings
} from '../../../shared/featureSwitches'
import { DEFAULT_SETTINGS } from '../../../shared/settingsDefaults'
import { chordLabel } from '../keys/chordLabel'
import { usageScore, type HostUsage } from '../hostUsage'
import { searchSettings, type SettingsEntry, type SettingsView } from './settings/searchIndex'

export type PaletteChoice =
  | { host: Host }
  | { target: string }
  | { snippet: Snippet }
  | { action: Action }
  | { workspace: Workspace }
  | { container: ContainerTarget }
  | { settings: string; entry?: SettingsEntry }
  /** Puts this text in the search box; the palette stays open. */
  | { fill: string }

const MAX_ROWS = 12
/** Hosts shown before anything is typed. */
export const TOP_HOSTS = 5

export interface Row {
  key: string
  label: string
  detail?: string
  /** Heading above the first row of each section. */
  section?: string
  choice: PaletteChoice
}

export interface PaletteData {
  hosts: Host[]
  snippets?: Snippet[]
  workspaces?: Workspace[]
  bindings?: Record<string, Action>
  /** Running containers and pods; null while they are still being read. */
  docker?: ContainerLists['docker'] | null
  k8s?: ContainerLists['k8s'] | null
  usage?: HostUsage
  /** Settings sections that exist with the current settings. */
  panes?: readonly string[]
  /** Commands and lists of a feature that is switched off are left out. */
  features?: FeatureSettings & SettingsView
  now?: number
}

export type SlashId = 'help' | 'hosts' | 'docker' | 'k8s' | 'snippets' | 'workspaces' | 'settings'

export const SLASH: ReadonlyArray<{ id: SlashId; text: string; feature?: FeatureKey }> = [
  { id: 'help', text: 'Everything you can open from here' },
  { id: 'hosts', text: 'All saved hosts' },
  { id: 'docker', text: 'Running Docker or Podman containers', feature: 'containersEnabled' },
  { id: 'k8s', text: 'Running Kubernetes pods', feature: 'containersEnabled' },
  { id: 'snippets', text: 'Saved commands and macros', feature: 'snippetsEnabled' },
  { id: 'workspaces', text: 'Saved tab layouts', feature: 'workspacesEnabled' },
  { id: 'settings', text: 'Every setting' }
]

/** "/docker web" as its command and search text; a lone "/do" is still being typed. */
export function parseSlash(query: string): { id: SlashId | null; rest: string } | null {
  const m = /^\s*\/(\S*)(\s+.*)?$/.exec(query)
  if (!m) return null
  const word = m[1].toLowerCase()
  const id = SLASH.find((s) => s.id === word)?.id ?? null
  return { id, rest: id ? (m[2] ?? '').trim() : word }
}

/** Commands worth searching for (the palette itself is left out). */
const commandsOf = (f: FeatureSettings): ActionDef[] =>
  visibleActions(f).filter((a) => a.id !== 'palette.open' && !a.id.startsWith('tab.goto'))

/** False for "/docker" and the like while their feature is switched off. */
export const slashOn = (id: SlashId, f: FeatureSettings): boolean => {
  const feature = SLASH.find((s) => s.id === id)?.feature
  return feature === undefined || f[feature]
}

const best = (q: string, ...texts: string[]): number =>
  Math.max(...texts.map((t) => fuzzyScore(q, t) ?? -Infinity))

/** The items that match, best first; all of them in their own order without a query. */
function ranked<T>(q: string, items: readonly T[], texts: (t: T) => string[]): T[] {
  if (!q) return [...items]
  return items
    .map((t) => ({ t, s: best(q, ...texts(t)) }))
    .filter((x) => x.s > -Infinity)
    .sort((a, b) => b.s - a.s)
    .map((x) => x.t)
}

const addr = (h: Host): string => (h.username ? `${h.username}@${h.host}` : h.host)

const hostRows = (q: string, hosts: readonly Host[], section?: string): Row[] =>
  ranked(q, hosts, (h) => [h.name, addr(h)]).map((h) => ({
    key: h.id,
    label: h.name,
    detail: addr(h),
    section,
    choice: { host: h }
  }))

/** Most used first; hosts never opened keep their saved order after them. */
export const byUse = (hosts: readonly Host[], usage: HostUsage, now: number): Host[] =>
  hosts
    .map((h) => ({ h, s: usageScore(usage, h.id, now) }))
    .sort((a, b) => b.s - a.s)
    .map((x) => x.h)

function dockerRows(q: string, d: PaletteData['docker']): Row[] {
  if (!d) return []
  return ranked(q, d.items, (c) => [c.name, c.image]).map((c) => ({
    key: 'docker:' + c.id,
    label: c.name,
    detail: `${d.engine === 'podman' ? 'Podman' : 'Docker'} · ${c.image}`,
    choice: { container: { kind: 'docker', engine: d.engine, id: c.id, name: c.name } }
  }))
}

function podRows(q: string, k: PaletteData['k8s']): Row[] {
  if (!k?.context) return []
  const context = k.context
  const all = k.items.flatMap((p) =>
    (p.containers.length > 1 ? p.containers : [null]).map((container) => ({ p, container }))
  )
  return ranked(q, all, (x) => [x.p.name, x.p.namespace, x.container ?? '']).map(
    ({ p, container }) => ({
      key: `k8s:${p.namespace}/${p.name}/${container ?? ''}`,
      label: container ? `${p.name} / ${container}` : p.name,
      detail: `Kubernetes · ${p.namespace}`,
      choice: {
        container: { kind: 'k8s', context, namespace: p.namespace, pod: p.name, container }
      }
    })
  )
}

const snippetRows = (q: string, snippets: readonly Snippet[]): Row[] =>
  ranked(q, snippets, (s) => [s.name, s.command]).map((s) => ({
    key: 'snippet:' + s.id,
    label: s.name,
    detail: s.command.split('\n')[0].slice(0, 60),
    choice: { snippet: s }
  }))

const workspaceRows = (q: string, workspaces: readonly Workspace[]): Row[] =>
  ranked(q, workspaces, (w) => [w.name, 'workspace']).map((w) => {
    const n = w.snapshot.tabs.length
    return {
      key: 'workspace:' + w.id,
      label: w.name,
      detail: `Workspace · ${n} tab${n === 1 ? '' : 's'}`,
      choice: { workspace: w }
    }
  })

const slashRows = (q: string, f: FeatureSettings, section?: string): Row[] =>
  SLASH.filter(
    (s) => slashOn(s.id, f) && (s.id.startsWith(q) || s.text.toLowerCase().includes(q))
  ).map((s) => ({
    key: 'slash:' + s.id,
    label: '/' + s.id,
    detail: s.text,
    section,
    choice: { fill: `/${s.id} ` }
  }))

function settingRows(q: string, panes: readonly string[], shown: SettingsView): Row[] {
  const open = panes.map((p): Row => ({
    key: 'pane:' + p,
    label: `Settings: ${p}`,
    section: 'Settings',
    choice: { settings: p }
  }))
  if (!q) return open
  const word = q.toLowerCase()
  return [
    ...open.filter((r) => r.label.toLowerCase().includes(word)),
    ...searchSettings(q, shown)
      .filter((e) => panes.includes(e.pane))
      .map((e) => ({
        key: `setting:${e.pane}/${e.text}`,
        label: e.text,
        detail: `Settings · ${e.pane}`,
        section: 'Settings',
        choice: { settings: e.pane, entry: e }
      }))
  ]
}

function commandRows(
  q: string,
  bindings: Record<string, Action>,
  features: FeatureSettings,
  grouped = false
): Row[] {
  const commands = commandsOf(features)
  const chordOf = (a: Action): string | undefined => {
    const c = Object.keys(bindings).find((k) => bindings[k] === a)
    return c ? chordLabel(c) : undefined
  }
  const list = ranked(q, commands, (a) => [a.label, a.group])
  // Without a search the headings need each group in one piece.
  if (grouped && !q) {
    const groups = [...new Set(commands.map((a) => a.group))]
    list.sort((a, b) => groups.indexOf(a.group) - groups.indexOf(b.group))
  }
  return list.map((a) => ({
    key: 'action:' + a.id,
    label: a.label,
    detail: chordOf(a.id),
    section: grouped ? (q ? 'Commands' : a.group) : undefined,
    choice: { action: a.id }
  }))
}

/**
 * Nothing typed: the most used hosts only. Typed text searches hosts, containers,
 * workspaces, snippets and commands. "/docker", "/help"… list one kind in full, and
 * a leading ">" searches commands only.
 */
export function buildRows(query: string, d: PaletteData): Row[] {
  const { hosts, bindings = {}, panes = [], features = DEFAULT_SETTINGS } = d
  const snippets = features.snippetsEnabled ? (d.snippets ?? []) : []
  const workspaces = features.workspacesEnabled ? (d.workspaces ?? []) : []
  const docker = features.containersEnabled ? d.docker : null
  const k8s = features.containersEnabled ? d.k8s : null
  const used = byUse(hosts, d.usage ?? {}, d.now ?? Date.now())
  const q = query.trim()
  if (q.startsWith('>')) return commandRows(q.slice(1).trim(), bindings, features)

  const slash = parseSlash(query)
  if (slash) {
    const { id, rest } = slash
    switch (id) {
      case null:
        return slashRows(rest, features)
      case 'hosts':
        return hostRows(rest, used)
      case 'docker':
        return dockerRows(rest, docker)
      case 'k8s':
        return podRows(rest, k8s)
      case 'snippets':
        return snippetRows(rest, snippets)
      case 'workspaces':
        return workspaceRows(rest, workspaces)
      case 'settings':
        return settingRows(rest, panes, features)
      case 'help':
        return [
          ...slashRows(rest.toLowerCase(), features, 'Lists').filter((r) => r.key !== 'slash:help'),
          ...commandRows(rest, bindings, features, true),
          ...settingRows(rest, panes, features)
        ]
    }
  }

  if (!q) {
    if (hosts.length > 0)
      return hostRows(
        '',
        used.slice(0, TOP_HOSTS),
        hosts.length > TOP_HOSTS ? 'Most used hosts' : 'Hosts'
      )
    // Nothing saved yet: a first Ctrl+K is never an empty box.
    const first = commandRows('', bindings, features)
    return [
      ...first.filter((r) => r.key === 'action:host.new'),
      ...first.filter((r) => r.key !== 'action:host.new')
    ].slice(0, TOP_HOSTS)
  }

  const rows: Row[] = []
  // The default user is resolved by main; here the input only has to parse.
  if (parseTarget(q, '_'))
    rows.push({ key: 'target', label: `Connect: ${q}`, choice: { target: q } })
  rows.push(
    ...hostRows(q, used),
    ...dockerRows(q, docker),
    ...workspaceRows(q, workspaces),
    ...snippetRows(q, snippets)
  )
  // Many similar hosts must not push a container or snippet of exactly this name off the list.
  const exact = rows.filter((r) => isExact(r, q))
  const shown = rows.filter((r) => r.key === 'target' || !exact.includes(r))
  shown.splice(shown[0]?.key === 'target' ? 1 : 0, 0, ...exact)
  return [...shown, ...commandRows(q, bindings, features)].slice(0, MAX_ROWS)
}

const isExact = (r: Row, q: string): boolean =>
  r.key !== 'target' && r.label.toLowerCase() === q.toLowerCase()

/** A saved match beats guessing a target, unless the input looks like user@host:port. */
export const initialIndex = (query: string, rows: Row[]): number =>
  rows[0]?.key === 'target' && rows.length > 1 && !/[@:]/.test(query) ? 1 : 0
