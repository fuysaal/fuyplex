import { PROTOCOLS } from '../../../shared/types'
import type { Host } from '../../../shared/types'

/**
 * Hosts by group: named groups alphabetically (saved empty groups included),
 * then ungrouped (null) last when it has hosts.
 */
export function groupHosts(
  hosts: Host[],
  groups: readonly string[] = []
): Array<[string | null, Host[]]> {
  const m = new Map<string | null, Host[]>(groups.map((g) => [g, []]))
  for (const h of hosts) m.set(h.group, [...(m.get(h.group) ?? []), h])
  const named = [...m.keys()]
    .filter((k): k is string => k !== null)
    .sort((a, b) => a.localeCompare(b, 'en'))
  const keys: Array<string | null> = m.has(null) ? [...named, null] : named
  return keys.map((k) => [k, m.get(k)!])
}

/** SSH hosts open a terminal; RDP hosts open the Windows Remote Desktop client. */
export const canOpen = (h: Host): boolean => PROTOCOLS.includes(h.protocol)
