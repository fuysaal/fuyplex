import { describe, expect, it } from 'vitest'
import { parseSettingsInput } from '../../src/main/store/settings'

const LOGS = process.platform === 'win32' ? 'D:\\logs' : '/var/log/fuyplex'
const ok = { fontFamily: 'Consolas', fontSize: 14, theme: 'dark', shell: null, scrollback: 5000 }

describe('parseSettingsInput', () => {
  it('accepts valid settings', () => {
    expect(parseSettingsInput(ok)).toMatchObject(ok)
    expect(parseSettingsInput({ ...ok, shell: 'C:\\x\\pwsh.exe', theme: 'light' }).theme).toBe(
      'light'
    )
  })
  it('missing scrollback (older renderer) gets the default', () => {
    const old: Record<string, unknown> = { ...ok }
    delete old.scrollback
    expect(parseSettingsInput(old).scrollback).toBe(20_000)
  })
  it.each([
    ['null', null],
    ['empty font', { ...ok, fontFamily: '' }],
    ['long font', { ...ok, fontFamily: 'a'.repeat(201) }],
    ['size 7', { ...ok, fontSize: 7 }],
    ['size 33', { ...ok, fontSize: 33 }],
    ['fraction', { ...ok, fontSize: 12.5 }],
    ['theme', { ...ok, theme: 'blue' }],
    ['empty shell', { ...ok, shell: '' }],
    ['long shell', { ...ok, shell: 'a'.repeat(261) }],
    ['shell number', { ...ok, shell: 3 }],
    ['scrollback 999', { ...ok, scrollback: 999 }],
    ['scrollback above max', { ...ok, scrollback: 1_000_001 }],
    ['scrollback fraction', { ...ok, scrollback: 1500.5 }]
  ])('rejects %s', (_n, v) => {
    expect(() => parseSettingsInput(v)).toThrow('INVALID_ARGS')
  })
})

describe('look and behaviour settings', () => {
  it('older files and renderers get defaults for every newer field', () => {
    expect(
      parseSettingsInput({ fontFamily: 'X', fontSize: 14, theme: 'dark', shell: null })
    ).toMatchObject({
      colorScheme: 'auto',
      cursorStyle: 'block',
      cursorBlink: false,
      lineHeight: 1,
      letterSpacing: 0,
      copyOnSelect: false,
      pasteWarning: true,
      notifications: true,
      sessionLogging: false,
      logDir: null
    })
  })
  it('accepts valid values', () => {
    const s = parseSettingsInput({
      ...ok,
      colorScheme: 'nocturne',
      cursorStyle: 'bar',
      lineHeight: 1.2,
      letterSpacing: 1,
      logDir: LOGS
    })
    expect(s).toMatchObject({ colorScheme: 'nocturne', cursorStyle: 'bar', logDir: LOGS })
  })
  it.each([
    ['unknown scheme', { colorScheme: 'neon' }],
    ['cursor', { cursorStyle: 'beam' }],
    ['line height', { lineHeight: 3 }],
    ['letter spacing', { letterSpacing: 0.5 }],
    ['relative log dir', { logDir: 'logs' }],
    ['bool as string', { notifications: 'yes' }]
  ])('rejects %s', (_n, extra) => {
    expect(() => parseSettingsInput({ ...ok, ...extra })).toThrow('INVALID_ARGS')
  })
})

describe('switches added in 0.5', () => {
  it.each(['confirmClose', 'gpuAcceleration', 'inlineImages', 'clickableLinks'])(
    '%s is on by default, can be turned off, and refuses a non-boolean',
    (k) => {
      expect((parseSettingsInput(ok) as unknown as Record<string, unknown>)[k]).toBe(true)
      expect(
        (parseSettingsInput({ ...ok, [k]: false }) as unknown as Record<string, unknown>)[k]
      ).toBe(false)
      expect(() => parseSettingsInput({ ...ok, [k]: 'no' })).toThrow('INVALID_ARGS')
    }
  )
  it('the reverse-shell listener is off until the user turns it on', () => {
    expect(parseSettingsInput(ok).listenerEnabled).toBe(false)
    expect(parseSettingsInput({ ...ok, listenerEnabled: true }).listenerEnabled).toBe(true)
  })
})

describe('feature switches added in 0.9.7', () => {
  it.each([
    'containersEnabled',
    'tunnelsEnabled',
    'passwordManagersEnabled',
    'sftpEnabled',
    'snippetsEnabled'
  ])('%s stays on for existing users, can be turned off, and refuses a non-boolean', (k) => {
    const get = (v: unknown): unknown => (v as Record<string, unknown>)[k]
    expect(get(parseSettingsInput(ok))).toBe(true)
    expect(get(parseSettingsInput({ ...ok, [k]: false }))).toBe(false)
    expect(() => parseSettingsInput({ ...ok, [k]: 'no' })).toThrow('INVALID_ARGS')
  })
})
