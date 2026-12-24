import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, test } from 'vitest'
import { removeOldAdminProfiles } from '../../src/main/adminProfiles'

test('only old profiles of the admin helper are removed', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-profiles-'))
  const old = new Date(Date.now() - 2 * 60 * 60_000)
  for (const name of ['fuyplex-admin-aaa', 'fuyplex-admin-bbb-old', 'fuyplex-admin-new', 'other']) {
    fs.mkdirSync(path.join(tmp, name))
    fs.writeFileSync(path.join(tmp, name, 'data_0'), 'x')
    if (name !== 'fuyplex-admin-new') fs.utimesSync(path.join(tmp, name), old, old)
  }
  await removeOldAdminProfiles(tmp)
  expect(fs.readdirSync(tmp).sort()).toEqual(['fuyplex-admin-new', 'other'])
  await removeOldAdminProfiles(path.join(tmp, 'missing'))
  fs.rmSync(tmp, { recursive: true, force: true })
})
