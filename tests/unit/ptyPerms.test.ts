import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { expect, test } from 'vitest'

const { fixPtyPerms } = createRequire(import.meta.url)('../../scripts/pty-perms.cjs') as {
  fixPtyPerms: (ptyDir: string) => string[]
}

// Windows has no execute bit; the helper only matters on macOS.
test.skipIf(process.platform === 'win32')(
  'every node-pty spawn-helper becomes executable (macOS terminals need it)',
  () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-pty-'))
    try {
      const helpers = ['darwin-arm64', 'darwin-x64'].map((d) => {
        fs.mkdirSync(path.join(dir, 'prebuilds', d), { recursive: true })
        const f = path.join(dir, 'prebuilds', d, 'spawn-helper')
        fs.writeFileSync(f, '')
        fs.chmodSync(f, 0o644)
        return f
      })
      fs.mkdirSync(path.join(dir, 'prebuilds', 'win32-x64'))
      expect(fixPtyPerms(dir).sort()).toEqual(helpers.sort())
      for (const f of helpers) expect(fs.statSync(f).mode & 0o777).toBe(0o755)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }
)

test('a missing node-pty folder finds nothing and does not throw', () => {
  expect(fixPtyPerms(path.join(os.tmpdir(), 'fuyplex-no-such-pty'))).toEqual([])
})
