import type { Forward } from './types'

/** A port forward of an open SSH session (Tunnels panel). */
export interface TunnelInfo {
  id: string
  /** user@host:port of the SSH session that carries it. */
  owner: string
  type: Forward['type']
  bindPort: number
  host: string
  port: number
  state: 'starting' | 'up' | 'failed'
  message: string
  since: number
}
