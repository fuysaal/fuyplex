import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from 'vitest'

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
