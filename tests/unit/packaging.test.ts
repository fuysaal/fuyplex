import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import os from 'node:os'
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

// The Linux launcher must bypass Chromium initialization, not weaken its sandbox.
test('Linux packages contain a headless CLI launcher', async () => {
  const hook = createRequire(import.meta.url)(path.resolve('scripts/after-pack.cjs')) as {
    default: (context: unknown) => Promise<void>
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-package-cli-'))
  try {
    await hook.default({ electronPlatformName: 'linux', appOutDir: dir, targets: [] })
    const file = path.join(dir, 'bin', 'fuyplex')
    const launcher = fs.readFileSync(file, 'utf8')
    expect(launcher).toContain('#!/bin/sh\n')
    expect(launcher).toContain('export ELECTRON_RUN_AS_NODE=1')
    expect(launcher).toContain('unset NODE_OPTIONS NODE_PATH ELECTRON_NO_ASAR')
    expect(launcher).toContain(
      'exec "$root/fuyplex" "$root/resources/app.asar/out/main/cliEntry.js" "$@"'
    )
    expect(launcher).not.toContain('--no-sandbox')
    expect(launcher).not.toContain('\r')
    if (process.platform !== 'win32') expect(fs.statSync(file).mode & 0o111).toBe(0o111)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
