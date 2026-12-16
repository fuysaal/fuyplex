import type { PaneSpec } from '../useWorkspace'
import type { PaneId } from './splitTree'
import type { Tab } from './tabs'

/** Suffix added to a tab title when its session ends without an exit code. */
export const DISCONNECTED = ' (disconnected)'

export type TabIcon = 'local' | 'ssh' | 'sftp' | 'logs' | 'disconnected'

/** Glyph shown before a tab title: kind of the focused pane, or a warning once disconnected. */
export function tabIcon(tab: Tab, specs: ReadonlyMap<PaneId, PaneSpec>): TabIcon {
  if (tab.title.endsWith(DISCONNECTED)) return 'disconnected'
  const kind = specs.get(tab.focused)?.kind
  if (kind === 'project') return 'logs'
  return kind === 'ssh' || kind === 'sftp' || kind === 'logs' ? kind : 'local'
}
