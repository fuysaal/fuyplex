/**
 * Accent colour (buttons, focus ring, selected items). A preset name or any
 * #rrggbb; the shades are derived so text on and in that colour stays
 * readable (WCAG 4.5:1) in both themes.
 */

export const ACCENT_PRESETS = {
  steel: { label: 'Steel', hex: '#7c9cc4' },
  graphite: { label: 'Graphite', hex: '#8a96a8' },
  blue: { label: 'Blue', hex: '#3b82f6' },
  indigo: { label: 'Indigo', hex: '#6366f1' },
  teal: { label: 'Teal', hex: '#14b8a6' },
  green: { label: 'Green', hex: '#22c55e' },
  amber: { label: 'Amber', hex: '#f59e0b' },
  rose: { label: 'Rose', hex: '#f43f5e' },
  violet: { label: 'Violet', hex: '#8b5cf6' }
} as const
export type AccentPreset = keyof typeof ACCENT_PRESETS
export const DEFAULT_ACCENT: AccentPreset = 'steel'

export const isAccent = (v: unknown): v is string =>
  typeof v === 'string' && (Object.hasOwn(ACCENT_PRESETS, v) || /^#[0-9a-fA-F]{6}$/.test(v))

export const accentHex = (v: string): string =>
  Object.hasOwn(ACCENT_PRESETS, v) ? ACCENT_PRESETS[v as AccentPreset].hex : v

type Rgb = [number, number, number]
const toRgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb
const toHex = (c: Rgb): string =>
  '#' +
  c
    .map((x) =>
      Math.round(Math.min(255, Math.max(0, x)))
        .toString(16)
        .padStart(2, '0')
    )
    .join('')

export function luminance(hex: string): number {
  const [r, g, b] = toRgb(hex).map((v) => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

/** Mixes `hex` toward black (t<0) or white (t>0). */
function shade(hex: string, t: number): string {
  const c = toRgb(hex)
  const to = t < 0 ? 0 : 255
  const k = Math.abs(t)
  return toHex(c.map((x) => x + (to - x) * k) as Rgb)
}

/** First shade of `hex` (darker or lighter) that reaches `ratio` against every colour in `on`. */
function readable(hex: string, on: string[], dir: -1 | 1, ratio = 4.6): string {
  for (let i = 0; i <= 50; i++) {
    const c = shade(hex, (dir * i) / 50)
    if (on.every((b) => contrast(c, b) >= ratio)) return c
  }
  return dir < 0 ? '#000000' : '#ffffff'
}

const rgba = (hex: string, a: number): string => `rgba(${toRgb(hex).join(', ')}, ${a})`

/** CSS custom properties for an accent in a theme. */
export function accentTokens(value: string, theme: 'dark' | 'light'): Record<string, string> {
  const base = accentHex(isAccent(value) ? value : DEFAULT_ACCENT)
  const surfaces = theme === 'dark' ? ['#141414', '#2c2c2f', '#262628'] : ['#ffffff', '#ececef']
  // Filled buttons carry white text.
  const fill = readable(base, ['#ffffff'], -1)
  const text = readable(base, surfaces, theme === 'dark' ? 1 : -1)
  return {
    '--accent': theme === 'dark' ? text : base,
    '--accent-fill': fill,
    '--accent-fill-hover': readable(shade(fill, -0.12), ['#ffffff'], -1),
    '--accent-text': text,
    '--accent-soft': rgba(base, theme === 'dark' ? 0.16 : 0.12),
    '--focus-ring': rgba(theme === 'dark' ? text : base, 0.55),
    '--pane-ring': rgba(theme === 'dark' ? text : base, 0.22)
  }
}
