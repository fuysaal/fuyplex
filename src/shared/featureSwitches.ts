import { ACTIONS, type Action, type ActionDef } from './actions'
import type { Settings } from './types'

/** The settings that switch a whole feature on or off. */
export type FeatureKey =
  | 'aiEnabled'
  | 'commandTimeline'
  | 'containersEnabled'
  | 'globalSearchEnabled'
  | 'listenerEnabled'
  | 'passwordManagersEnabled'
  | 'projectModeEnabled'
  | 'sftpEnabled'
  | 'snippetsEnabled'
  | 'tunnelsEnabled'
  | 'workspacesEnabled'

export type FeatureSettings = Pick<Settings, FeatureKey>

/** The feature an action belongs to; every other action is always there. */
const FEATURE_OF: Partial<Record<Action, FeatureKey>> = {
  'ai.ask': 'aiEnabled',
  'evidence.add': 'projectModeEnabled',
  'evidence.screenshot': 'projectModeEnabled',
  'listener.open': 'listenerEnabled',
  'pane.openSftp': 'sftpEnabled',
  'project.open': 'projectModeEnabled',
  'term.findAll': 'globalSearchEnabled',
  'term.upgradeShell': 'listenerEnabled',
  'timeline.open': 'commandTimeline',
  'tunnels.open': 'tunnelsEnabled'
}

/** False for an action of a feature that is switched off: not in menus, not on its shortcut. */
export function actionOn(action: Action, s: FeatureSettings): boolean {
  const f = FEATURE_OF[action]
  return f === undefined || s[f]
}

export const visibleActions = (s: FeatureSettings): ActionDef[] =>
  ACTIONS.filter((a) => actionOn(a.id, s))
