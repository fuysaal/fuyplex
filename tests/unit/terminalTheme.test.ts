import fs from 'node:fs'
import path from 'node:path'
import {
  DARK,
  LIGHT,
  TERMINAL_FONT,
  terminalOptions,
  windowsPty,
  xtermTheme
} from '../../src/renderer/src/terminalTheme'
import { DEFAULT_SETTINGS } from '../../src/shared/settingsDefaults'
import { SCHEMES } from '../../src/shared/schemes'

describe('terminal look', () => {
  test('dark background is darker than the old #1e1e1e and matches --bg', () => {
    const css = fs.readFileSync(path.resolve('src/renderer/src/theme.css'), 'utf8')
    const bg = /--bg:\s*(#[0-9a-f]{6})/i.exec(css)![1]
    expect(DARK.background).toBe(bg)
    expect(parseInt(DARK.background!.slice(1, 3), 16)).toBeLessThan(0x1e)
  })

  // Red and both blues are lighter than Apple's: those are hard to read on this background.
  test('uses the macOS Terminal.app ANSI palette, readable', () => {
    expect(DARK).toMatchObject({
      black: '#000000',
      red: '#e34b35',
      green: '#25bc24',
      yellow: '#adad27',
      blue: '#7a66ff',
      magenta: '#d338d3',
      cyan: '#33bbc8',
      white: '#cbcccd',
      brightBlack: '#818383',
      brightRed: '#fc391f',
      brightGreen: '#31e722',
      brightYellow: '#eaec23',
      brightBlue: '#8f82ff',
      brightMagenta: '#f935f8',
      brightCyan: '#14f0f0',
      brightWhite: '#e9ebeb'
    })
    expect(LIGHT.background).toBe('#ffffff')
  })

  test('Menlo-style font with a bundled fallback', () => {
    expect(TERMINAL_FONT).toBe("'Meslo LG M', 'DejaVu Sans Mono', monospace")
  })

  test('options follow settings, scrollback included', () => {
    const o = terminalOptions(
      {
        ...DEFAULT_SETTINGS,
        fontFamily: 'X',
        theme: 'light',
        scrollback: 250_000,
        colorScheme: 'auto'
      },
      13,
      null
    )
    expect(o).toMatchObject({
      fontFamily: 'X',
      fontSize: 13,
      theme: LIGHT,
      scrollback: 250_000,
      cursorBlink: false,
      cursorStyle: 'block',
      lineHeight: 1,
      drawBoldTextInBrightColors: true
    })
    expect(o.windowsPty).toBeUndefined()
  })

  test('windowsPty only for local Windows sessions with a known build', () => {
    expect(windowsPty('local', 22631)).toEqual({ backend: 'conpty', buildNumber: 22631 })
    expect(windowsPty('ssh', 22631)).toBeUndefined()
    expect(windowsPty('local', null)).toBeUndefined()
  })
})

test('every scheme has 16 colours and a readable foreground', () => {
  const lum = (hex: string): number => {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  for (const s of SCHEMES) {
    expect(s.ansi, s.id).toHaveLength(16)
    const [hi, lo] = [lum(s.foreground), lum(s.background)].sort((a, b) => b - a)
    expect((hi + 0.05) / (lo + 0.05), s.id).toBeGreaterThanOrEqual(4.5)
    // The two schemes a new install shows: every hue is readable as text.
    if (s.id === 'graphite' || s.id === 'paper')
      for (const i of [1, 2, 3, 4, 5, 6, 9, 10, 11, 12, 13, 14]) {
        const [a, b] = [lum(s.ansi[i]), lum(s.background)].sort((x, y) => y - x)
        expect((a + 0.05) / (b + 0.05), `${s.id} ${i}`).toBeGreaterThanOrEqual(4.5)
      }
    expect(xtermTheme(s.id, 'dark')).toMatchObject({
      background: s.background,
      brightWhite: s.ansi[15]
    })
  }
  expect(xtermTheme('auto', 'light').background).toBe('#ffffff')
})
