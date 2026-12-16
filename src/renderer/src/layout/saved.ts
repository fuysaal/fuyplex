import { isShellId } from '../../../shared/types'
import type { SavedPane, SavedSpec, Snapshot, SplitNode } from '../../../shared/snapshot'
import type { PaneSpec } from '../useWorkspace'
import type { TabsState } from './tabs'
import { DISCONNECTED } from './tabIcon'

/** What can be reopened later; SFTP over a terminal's live connection cannot. */
export function toSaved(spec: PaneSpec): SavedSpec | null {
  switch (spec.kind) {
    case 'local':
      return spec.shell ? { kind: 'local', shell: spec.shell } : { kind: 'local' }
    case 'ssh':
      return { kind: 'ssh', spec: { ...spec.spec } }
    case 'sftp':
      return spec.source.kind === 'ssh'
        ? { kind: 'sftp', source: { kind: 'ssh', hostId: spec.source.hostId } }
        : null
    case 'logs':
      return { kind: 'logs' }
    case 'project':
      return { kind: 'project' }
    case 'attach':
      return { kind: 'local' }
    case 'container':
      return null
  }
}

/** Pane spec for a saved pane: same shell or server, in its folder, with its command. */
export function fromSaved(p: SavedPane): PaneSpec {
  const s = p.spec
  const extra = {
    ...(p.cwd ? { startIn: p.cwd } : {}),
    ...(p.run ? { run: p.run } : {}),
    ...(p.typed ? { typed: p.typed } : {})
  }
  switch (s.kind) {
    case 'local': {
      const shell = isShellId(s.shell) ? s.shell : undefined
      return { kind: 'local', ...(shell ? { shell } : {}), ...extra }
    }
    case 'ssh':
      return { kind: 'ssh', spec: s.spec, ...extra }
    case 'sftp':
      return { kind: 'sftp', source: s.source }
    case 'logs':
      return { kind: 'logs' }
    case 'project':
      return { kind: 'project' }
  }
}

/**
 * The open tabs as a snapshot. Panes that cannot be reopened become local
 * terminals inside a split; tabs made only of them are left out.
 */
export function takeSnapshot(
  state: TabsState,
  specs: ReadonlyMap<string, PaneSpec>,
  cwdOf: (id: string) => string | null,
  runOf: (id: string) => string | undefined = () => undefined
): Snapshot {
  const panes: Snapshot['panes'] = {}
  const tabs: Snapshot['tabs'] = []
  let active = 0
  for (const t of state.tabs) {
    const ids: string[] = []
    const walk = (n: SplitNode): void => {
      if (n.kind === 'leaf') ids.push(n.id)
      else {
        walk(n.a)
        walk(n.b)
      }
    }
    walk(t.root as SplitNode)
    const saved = ids.map((id) => {
      const spec = specs.get(id)
      return spec ? toSaved(spec) : null
    })
    if (saved.every((x) => x === null)) continue
    ids.forEach((id, i) => {
      const cwd = cwdOf(id)
      const run = runOf(id)
      panes[id] = {
        spec: saved[i] ?? { kind: 'local' },
        ...(cwd ? { cwd } : {}),
        ...(run ? { run } : {})
      }
    })
    if (t.id === state.active) active = tabs.length
    tabs.push({
      title: t.title.endsWith(DISCONNECTED) ? t.title.slice(0, -DISCONNECTED.length) : t.title,
      userTitle: t.userTitle,
      root: t.root as SplitNode,
      focused: t.focused
    })
  }
  return { version: 1, tabs, active, panes }
}
