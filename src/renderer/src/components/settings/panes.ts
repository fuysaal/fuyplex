import type { Settings } from '../../../../shared/types'

/** The sections of Settings, in order. */
export const PANES = [
  'General',
  'Appearance',
  'Prompt',
  'Connections',
  'Features',
  'Security',
  'Shortcuts',
  'Snippets',
  'Workspaces',
  'SSH keys',
  'Import / Export',
  'Update',
  'About'
] as const

export type Pane = (typeof PANES)[number]

/** Sections of features that are switched off are left out. */
export const panesFor = (s: Settings): Pane[] =>
  PANES.filter(
    (p) =>
      (p !== 'Workspaces' || s.workspacesEnabled) &&
      (p !== 'SSH keys' || s.keyManagerEnabled) &&
      (p !== 'Snippets' || s.snippetsEnabled)
  )
