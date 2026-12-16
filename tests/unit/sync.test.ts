import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { loadSync, saveSync, syncFile, syncInfo, touchSync } from '../../src/main/backup/sync'
import { SYNC_FILE } from '../../src/shared/backup'

let dir: string
let folder: string
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-sync-'))
  folder = path.join(dir, 'OneDrive')
  fs.mkdirSync(folder)
})
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

describe('sync folder', () => {
  it('no folder chosen', () => {
    expect(loadSync(dir)).toEqual({ folder: null, lastSync: null })
    expect(syncInfo(loadSync(dir))).toMatchObject({ folder: null, newerElsewhere: false })
  })
  it('a relative or damaged folder in sync.json is ignored', () => {
    fs.writeFileSync(
      path.join(dir, 'sync.json'),
      JSON.stringify({ folder: 'rel/dir', lastSync: 5 })
    )
    expect(loadSync(dir)).toEqual({ folder: null, lastSync: null })
  })
  it('folder without the file: nothing saved, nothing newer', () => {
    saveSync(dir, { folder, lastSync: null })
    const i = syncInfo(loadSync(dir))
    expect(i).toMatchObject({ folder, modified: null, newerElsewhere: false })
    expect(syncFile(folder)).toBe(path.join(folder, SYNC_FILE))
  })
  it('a file this PC wrote is not newer; one written later by another device is', () => {
    fs.writeFileSync(syncFile(folder), '{}')
    const s = touchSync(dir, { folder, lastSync: null }, new Date())
    expect(syncInfo(s).newerElsewhere).toBe(false)
    const later = new Date(Date.now() + 60_000)
    fs.utimesSync(syncFile(folder), later, later)
    expect(syncInfo(loadSync(dir)).newerElsewhere).toBe(true)
  })
  it('a file that was never loaded here counts as newer', () => {
    fs.writeFileSync(syncFile(folder), '{}')
    saveSync(dir, { folder, lastSync: null })
    expect(syncInfo(loadSync(dir)).newerElsewhere).toBe(true)
  })
})
