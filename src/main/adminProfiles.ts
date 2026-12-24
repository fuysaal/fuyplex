import fs from 'node:fs'
import path from 'node:path'

export const ADMIN_PROFILE_PREFIX = 'fuyplex-admin-'
const MIN_AGE = 60 * 60_000

/**
 * Removes throwaway profiles of earlier admin helpers that Windows still held when they
 * ended. One that is in use cannot be renamed, so it is left whole.
 */
export async function removeOldAdminProfiles(tmp: string, now = Date.now()): Promise<void> {
  const names = await fs.promises.readdir(tmp).catch(() => [] as string[])
  for (const name of names) {
    if (!name.startsWith(ADMIN_PROFILE_PREFIX)) continue
    const p = path.join(tmp, name)
    try {
      if (now - (await fs.promises.stat(p)).mtimeMs <= MIN_AGE) continue
      const gone = p.endsWith('-old') ? p : p + '-old'
      if (gone !== p) await fs.promises.rename(p, gone)
      await fs.promises.rm(gone, { recursive: true, force: true })
    } catch {
      /* in use or already gone */
    }
  }
}
