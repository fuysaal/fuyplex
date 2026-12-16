/**
 * Fuyplex editions and features.
 *
 * Fuyplex is free and open source (Apache-2.0): every feature below is on for
 * everyone. This module is only the small vocabulary the UI and the main
 * process share to name features. There is no licence file, no activation and
 * nothing is ever sent anywhere.
 */

export type Tier = 'free' | 'pro' | 'security'

export type Feature =
  'tunnels' | 'jumpHost' | 'macros' | 'workspaces' | 'recordings' | 'ai' | 'project' | 'listener'

export const FEATURE_TIER: Record<Feature, Tier> = {
  tunnels: 'pro',
  jumpHost: 'pro',
  macros: 'pro',
  workspaces: 'pro',
  recordings: 'pro',
  ai: 'pro',
  project: 'security',
  listener: 'security'
}

export const FEATURE_LABEL: Record<Feature, string> = {
  tunnels: 'Port forwarding',
  jumpHost: 'Jump hosts',
  macros: 'Macros and the button bar',
  workspaces: 'Workspaces',
  recordings: 'Session recordings (asciinema)',
  ai: 'Local AI assistant',
  project: 'Project mode, evidence and reports',
  listener: 'Reverse-shell listener'
}

const RANK: Record<Tier, number> = { free: 0, pro: 1, security: 2 }
export const allows = (tier: Tier, f: Feature): boolean => RANK[tier] >= RANK[FEATURE_TIER[f]]

export interface LicenseState {
  /** Tier in effect; always the full edition in this open-source build. */
  tier: Tier
  /** Build date of this version (YYYY-MM-DD). */
  build: string
  /** Development (unpackaged) build. */
  dev: boolean
}
