import { app, ipcMain } from 'electron'
import { IPC } from '../shared/ipc'
import { allows, type Feature, type LicenseState, type Tier } from '../shared/license'

declare const __BUILD_DATE__: string
const BUILD = typeof __BUILD_DATE__ === 'string' ? __BUILD_DATE__ : '2000-01-01'

/**
 * Fuyplex is free and open source: every feature is on for everyone. There is
 * no licence file, no activation, no trial and no host limit.
 */
export function licenseState(): LicenseState {
  return { tier: 'security', build: BUILD, dev: !app.isPackaged }
}

export const currentTier = (): Tier => 'security'

/** Guards an optional feature at the call site. Always passes in this build. */
export function requireFeature(f: Feature): void {
  if (!allows(currentTier(), f)) throw new Error('LICENSE_REQUIRED')
}

export function registerLicenseIpc(): void {
  ipcMain.handle(IPC.licenseGet, () => licenseState())
}
