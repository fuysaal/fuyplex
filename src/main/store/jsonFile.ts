import fs from 'node:fs'
import path from 'node:path'

export function readJsonSafe<T>(file: string, fallback: T): T {
  let raw: string
  try {
    raw = fs.readFileSync(file, 'utf8')
  } catch {
    return fallback
  }
  return parseJsonSafe(file, raw, fallback)
}

/** Parse an already-read snapshot with the same corrupt-file recovery as readJsonSafe. */
export function parseJsonSafe<T>(file: string, raw: string, fallback: T): T {
  try {
    return JSON.parse(raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw) as T
  } catch {
    try {
      fs.renameSync(file, file + '.bak')
    } catch {
      // backup failed; still return fallback
    }
    return fallback
  }
}

export function writeJsonAtomic(file: string, data: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const tmp = file + '.tmp'
  // Owner-only on Linux / macOS: hosts, known_hosts and settings are not for other users.
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 })
  fs.renameSync(tmp, file)
}
