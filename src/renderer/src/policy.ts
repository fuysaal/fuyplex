import { createContext, useContext, useEffect, useState } from 'react'
import type { PolicySummary } from '../../shared/ipc'

const NONE: PolicySummary = {
  managed: [],
  disablePasswordSaving: false,
  disableTelnet: false,
  disableAgentForwarding: false,
  disableUpdateCheck: false
}

/** What the administrator manages (loaded once by the Settings window). */
export const PolicyContext = createContext<PolicySummary>(NONE)

/** Loads the policy summary (read by main at start). */
export function usePolicySummary(): PolicySummary {
  const [p, setP] = useState<PolicySummary>(NONE)
  useEffect(() => {
    void window.fuyplex.getPolicy().then(setP, () => setP(NONE))
  }, [])
  return p
}

/** `managed('aiEnabled')`: the setting is fixed by policy. */
export function useManaged(): (key: string) => boolean {
  const p = useContext(PolicyContext)
  return (key) => p.managed.includes(key)
}

export const MANAGED_HINT = 'Set by your administrator.'
