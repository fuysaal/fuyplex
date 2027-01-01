import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { expect, test, vi } from 'vitest'

// electron-builder replaces (does not merge) the top-level `files` list with a platform's
// own: sources and tests then end up in the package (happened once, 2026-12-03).
test('no platform section of electron-builder.yml sets its own files list', () => {
  const yml = fs.readFileSync(path.resolve('electron-builder.yml'), 'utf8')
  expect(yml).toMatch(/^files:/m)
  expect(yml).not.toMatch(/^[ \t]+files:/m)
})

// Pageant logins start ssh2's helper program; it cannot run from inside app.asar.
test('the Pageant helper is unpacked from the archive', () => {
  const yml = fs.readFileSync(path.resolve('electron-builder.yml'), 'utf8')
  expect(yml).toMatch(/asarUnpack:[\s\S]*- node_modules\/ssh2\/util\/pagent\.exe/)
})

// SentinelOne quarantined 0.9.6 (2026-12): unused programs stay out of the package.
test('programs Fuyplex never runs are not packaged', () => {
  const yml = fs.readFileSync(path.resolve('electron-builder.yml'), 'utf8')
  for (const dir of ['third_party', 'build/Release/conpty', 'prebuilds/*/conpty']) {
    expect(yml).toContain(`- '!node_modules/node-pty/${dir}/**'`)
  }
  expect(yml).toMatch(/^nsis:\r?\n(?:[ \t]+.*\r?\n)*?[ \t]+packElevateHelper: false/m)
})

test('the portable package leaves out elevate.exe too', async () => {
  const hook = createRequire(import.meta.url)(path.resolve('scripts/after-pack.cjs')) as {
    default: (context: unknown, compileWindowsCli?: (dir: string) => void) => Promise<void>
  }
  const targets = [
    { name: 'nsis', options: {} },
    { name: 'portable', options: {} }
  ]
  const compile = vi.fn()
  const appOutDir = path.resolve('test-package-output')
  await hook.default({ electronPlatformName: 'win32', targets, appOutDir }, compile)
  expect(compile).toHaveBeenCalledExactlyOnceWith(appOutDir)
  expect(targets[1].options).toEqual({ packElevateHelper: false })
  expect(targets[0].options).toEqual({})
})
