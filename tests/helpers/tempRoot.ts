import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/**
 * Points the temp folder of a whole test run at one new folder and returns its removal, so
 * no test can leave files behind. Not on macOS: its temp path is already close to the
 * length limit of Unix sockets.
 */
export function redirectTemp(): () => void {
  if (process.platform === 'darwin') return () => {}
  const root = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'fx-'))
  for (const name of ['TEMP', 'TMP', 'TMPDIR']) process.env[name] = root
  return () => {
    try {
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
    } catch (err) {
      console.warn('test files left in', root, (err as Error).message)
    }
  }
}
