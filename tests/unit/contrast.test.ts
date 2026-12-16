import fs from 'node:fs'
import path from 'node:path'

const css = fs.readFileSync(path.resolve('src/renderer/src/theme.css'), 'utf8')

function block(selector: string): Record<string, string> {
  const start = css.indexOf(selector + ' {')
  if (start < 0) throw new Error(`missing ${selector}`)
  const body = css.slice(start, css.indexOf('}', start))
  const out: Record<string, string> = {}
  for (const m of body.matchAll(/(--[\w-]+):\s*(#[0-9a-fA-F]{6})\b/g)) out[m[1]] = m[2]
  return out
}

const dark = block(':root')
const themes = { dark, light: { ...dark, ...block(":root[data-theme='light']") } }

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

describe.each(Object.entries(themes))('%s theme', (_name, t) => {
  test.each(['--text', '--text-muted'])('%s is readable on every surface', (fg) => {
    for (const bg of ['--bg', '--chrome', '--surface-1', '--surface-2', '--field']) {
      expect(contrast(t[fg], t[bg]), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5)
    }
  })

  test.each(['--accent-text', '--danger'])('%s text is readable on panels', (fg) => {
    for (const bg of ['--bg', '--surface-1']) {
      expect(contrast(t[fg], t[bg]), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5)
    }
  })

  test.each([
    ['--accent-fg', '--accent-fill'],
    ['--accent-fg', '--accent-fill-hover'],
    ['--danger-fg', '--danger-fill']
  ])('%s on %s (filled controls)', (fg, bg) => {
    expect(contrast(t[fg], t[bg])).toBeGreaterThanOrEqual(4.5)
  })
})
