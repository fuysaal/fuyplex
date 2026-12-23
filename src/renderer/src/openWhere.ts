/** Where a host opens: a new tab, beside the focused pane, or in the tab's largest pane. */
export type OpenWhere = 'tab' | 'splitRight' | 'split'
export type HostOpenIn = 'tab' | 'split'

/** Enter and double-click use the user's choice; with Ctrl they do the other one. */
export function openWhere(ctrl: boolean, openIn: HostOpenIn): OpenWhere {
  return ctrl === (openIn === 'split') ? 'tab' : 'split'
}
