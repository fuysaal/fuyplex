import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import fs, { statSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { readJsonSafe, writeJsonAtomic } from '../../src/main/store/jsonFile'
import {
  loadSettings,
  loadKeybindings,
  DEFAULT_SETTINGS,
  OLD_DEFAULT_FONTS
} from '../../src/main/store/settings'

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>()
  return { ...actual, statSync: vi.fn(actual.statSync) }
})

let dir: string
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-'))
})
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true })
})

describe('readJsonSafe', () => {
  it('missing file returns fallback, no bak', () => {
    const f = path.join(dir, 'a.json')
    expect(readJsonSafe(f, { x: 1 })).toEqual({ x: 1 })
    expect(fs.existsSync(f + '.bak')).toBe(false)
  })
  it('corrupt file returns fallback and backs up', () => {
    const f = path.join(dir, 'a.json')
    fs.writeFileSync(f, '{bad')
    expect(readJsonSafe(f, { x: 1 })).toEqual({ x: 1 })
    expect(fs.existsSync(f + '.bak')).toBe(true)
    expect(fs.existsSync(f)).toBe(false)
  })
  it('reads valid json', () => {
    const f = path.join(dir, 'a.json')
    fs.writeFileSync(f, '{"y":2}')
    expect(readJsonSafe(f, {})).toEqual({ y: 2 })
  })
})

it('validates unchanged content once and notices replacements, deletion and recreation', () => {
  const file = path.join(dir, 'settings.json')
  writeJsonAtomic(file, { fontSize: 16 })
  const read = vi.spyOn(fs, 'readFileSync')
  const parse = vi.spyOn(JSON, 'parse')
  const saved = JSON.stringify({ fontSize: 16 }, null, 2)
  try {
    const first = loadSettings(dir)
    first.fontSize = 24
    expect(loadSettings(dir).fontSize).toBe(16)
    expect(read.mock.calls.filter(([p]) => p === file)).toHaveLength(2)
    expect(parse.mock.calls.filter(([s]) => s === saved)).toHaveLength(1)
    writeJsonAtomic(file, { fontSize: 18 })
    expect(loadSettings(dir).fontSize).toBe(18)
    fs.unlinkSync(file)
    expect(loadSettings(dir).fontSize).toBe(DEFAULT_SETTINGS.fontSize)
    fs.writeFileSync(file, '{"fontSize":20}')
    expect(loadSettings(dir).fontSize).toBe(20)
  } finally {
    read.mockRestore()
    parse.mockRestore()
  }
})

it('does not reuse stale settings when same-size edits have identical metadata', () => {
  const file = path.join(dir, 'settings.json')
  const valid = JSON.stringify({ scrollback: 1_000_000, lockEnabled: true })
  const changed = JSON.stringify({ scrollback: 5_000_000, lockEnabled: false }) + ' '
  // Keep the write sizes identical and freeze metadata to reproduce coarse filesystem timestamps.
  const initial = valid + '  '
  expect(initial.length).toBe(changed.length)
  fs.writeFileSync(file, initial)
  const frozen = fs.statSync(file, { bigint: true })
  const stat = vi.mocked(statSync).mockReturnValue(frozen as unknown as fs.Stats)
  try {
    expect(loadSettings(dir).scrollback).toBe(1_000_000)
    expect(loadSettings(dir).lockEnabled).toBe(true)
    fs.writeFileSync(file, changed)
    expect(loadSettings(dir).scrollback).toBe(DEFAULT_SETTINGS.scrollback)
    expect(loadSettings(dir).lockEnabled).toBe(false)
  } finally {
    stat.mockRestore()
  }
})

it('clears cached data on corrupt and missing settings, then accepts restored content', () => {
  const file = path.join(dir, 'settings.json')
  fs.writeFileSync(file, '\uFEFF{"fontSize":18}')
  expect(loadSettings(dir).fontSize).toBe(18)
  fs.writeFileSync(file, '{invalid')
  expect(loadSettings(dir).fontSize).toBe(DEFAULT_SETTINGS.fontSize)
  expect(fs.existsSync(file + '.bak')).toBe(true)
  expect(loadSettings(dir).fontSize).toBe(DEFAULT_SETTINGS.fontSize)
  fs.writeFileSync(file, '\uFEFF{"fontSize":18}')
  expect(loadSettings(dir).fontSize).toBe(18)
})

describe('writeJsonAtomic', () => {
  it('creates parent dir, writes, leaves no tmp', () => {
    const f = path.join(dir, 'sub', 'a.json')
    writeJsonAtomic(f, { z: 3 })
    expect(JSON.parse(fs.readFileSync(f, 'utf8'))).toEqual({ z: 3 })
    expect(fs.existsSync(f + '.tmp')).toBe(false)
    writeJsonAtomic(f, { z: 4 })
    expect(JSON.parse(fs.readFileSync(f, 'utf8'))).toEqual({ z: 4 })
  })
})

describe('settings', () => {
  it('defaults when missing', () => {
    expect(loadSettings(dir)).toEqual(DEFAULT_SETTINGS)
    // Key defaults (new optional settings only add fields).
    expect(DEFAULT_SETTINGS).toMatchObject({
      fontFamily: "'Meslo LG M', 'DejaVu Sans Mono', monospace",
      fontSize: 14,
      theme: 'dark',
      shell: null,
      scrollback: 20_000,
      colorScheme: 'auto',
      cursorStyle: 'block',
      cursorBlink: false,
      lineHeight: 1,
      letterSpacing: 0,
      minimumContrast: 1,
      screenReader: false,
      copyOnSelect: false,
      pasteWarning: true,
      notifications: true,
      sessionLogging: false,
      logDir: null,
      promptStyle: 'shell',
      promptTemplate: '{user}@{host} {dir} % ',
      promptColors: true,
      logRetention: 'never',
      logRetentionDays: 90
    })
  })
  it('merges valid, drops wrong types', () => {
    fs.writeFileSync(
      path.join(dir, 'settings.json'),
      JSON.stringify({ fontSize: 18, theme: 'blue', fontFamily: 5, shell: 'pwsh.exe' })
    )
    expect(loadSettings(dir)).toEqual({ ...DEFAULT_SETTINGS, fontSize: 18, shell: 'pwsh.exe' })
  })
  it('keeps a valid scrollback, ignores one out of range', () => {
    const f = path.join(dir, 'settings.json')
    fs.writeFileSync(f, JSON.stringify({ scrollback: 1_000_000 }))
    expect(loadSettings(dir).scrollback).toBe(1_000_000)
    fs.writeFileSync(f, JSON.stringify({ scrollback: 5_000_000 }))
    expect(loadSettings(dir).scrollback).toBe(20_000)
  })
  it('replaces the old default font, keeps a custom one', () => {
    const f = path.join(dir, 'settings.json')
    for (const old of OLD_DEFAULT_FONTS) {
      fs.writeFileSync(f, JSON.stringify({ fontFamily: old }))
      expect(loadSettings(dir).fontFamily).toBe(DEFAULT_SETTINGS.fontFamily)
    }
    expect(DEFAULT_SETTINGS.fontFamily).toMatch(/^'Meslo LG M'/)
    fs.writeFileSync(f, JSON.stringify({ fontFamily: 'Consolas' }))
    expect(loadSettings(dir).fontFamily).toBe('Consolas')
  })
  it('loadKeybindings returns raw object', () => {
    expect(loadKeybindings(dir)).toEqual({})
    fs.writeFileSync(path.join(dir, 'keybindings.json'), '{"ctrl+d":"tab.new"}')
    expect(loadKeybindings(dir)).toEqual({ 'ctrl+d': 'tab.new' })
  })
})

describe('readJsonSafe BOM', () => {
  it('parses a UTF-8 BOM file without backing it up', () => {
    const f = path.join(dir, 'bom.json')
    fs.writeFileSync(f, '\uFEFF{"y":2}')
    expect(readJsonSafe(f, {})).toEqual({ y: 2 })
    expect(fs.existsSync(f)).toBe(true)
    expect(fs.existsSync(f + '.bak')).toBe(false)
  })
})

describe('renamed colour schemes', () => {
  it('old scheme ids load as their new names', async () => {
    const { migrateScheme, schemeFor } = await import('../../src/shared/schemes')
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-scheme-'))
    fs.writeFileSync(path.join(d, 'settings.json'), JSON.stringify({ colorScheme: 'dracula' }))
    expect(loadSettings(d).colorScheme).toBe('nocturne')
    expect(migrateScheme('macos-dark')).toBe('graphite')
    expect(schemeFor('solarized-light', 'dark').id).toBe('sunfade-light')
    fs.rmSync(d, { recursive: true, force: true })
  })
})

describe('file modes on Linux / macOS', () => {
  it.skipIf(process.platform === 'win32')('JSON files are owner-only (0600)', () => {
    const f = path.join(dir, 'sub', 'hosts.json')
    writeJsonAtomic(f, { a: 1 })
    expect(fs.statSync(f).mode & 0o777).toBe(0o600)
  })
})
