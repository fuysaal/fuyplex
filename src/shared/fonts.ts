/**
 * Terminal fonts offered in Settings > Appearance. All but Consolas ship with Fuyplex
 * (renderer/src/fonts.css, open licences); Consolas comes with Windows. Pure data.
 */

export interface TerminalFont {
  /** CSS family name; the first entry of the stored font stack. */
  family: string
  /** One line shown under the picker. */
  about: string
  /** False when the font comes from Windows rather than Fuyplex. */
  bundled: boolean
}

/** What every stack falls back to: bundled, so a missing font never changes the cell size. */
export const FONT_FALLBACK = "'DejaVu Sans Mono', monospace"

export const TERMINAL_FONTS: readonly TerminalFont[] = [
  { family: 'Meslo LG M', about: 'Closest to the macOS Terminal font (Menlo)', bundled: true },
  { family: 'JetBrains Mono', about: 'Tall letters, made for long coding sessions', bundled: true },
  { family: 'Fira Code', about: 'Clear and wide; popular with developers', bundled: true },
  { family: 'Cascadia Code', about: 'The Windows Terminal font', bundled: true },
  { family: 'Cascadia Mono', about: 'Windows Terminal font, plainer letter shapes', bundled: true },
  { family: 'Hack', about: 'Made for source code; very readable when small', bundled: true },
  { family: 'Source Code Pro', about: "Adobe's coding font, light and open", bundled: true },
  { family: 'IBM Plex Mono', about: "IBM's typeface, with a technical look", bundled: true },
  { family: 'Ubuntu Mono', about: 'The Ubuntu terminal font, narrow and round', bundled: true },
  { family: 'Iosevka', about: 'Narrow: more columns fit side by side', bundled: true },
  { family: 'DejaVu Sans Mono', about: 'The classic Linux terminal font', bundled: true },
  { family: 'Consolas', about: 'The Windows console font', bundled: false }
]

/** The default: the Mac look. */
export const DEFAULT_TERMINAL_FONT = `'Meslo LG M', ${FONT_FALLBACK}`

/** Default font before 0.7; a saved copy of it moves to the new default. */
export const OLD_DEFAULT_FONT = "'SF Mono', Menlo, 'DejaVu Sans Mono', monospace"

/** The stored setting for a font picked from the list. */
export const fontStack = (family: string): string =>
  family === 'DejaVu Sans Mono' ? FONT_FALLBACK : `'${family}', ${FONT_FALLBACK}`

/** First family of a stack, without quotes ("'Fira Code', x" -> "Fira Code"). */
export function firstFamily(stack: string): string {
  const first = stack.split(',')[0] ?? ''
  return first.trim().replace(/^['"]|['"]$/g, '')
}

/** The listed font a stored stack starts with, or null for a custom stack. */
export function listedFont(stack: string): TerminalFont | null {
  const f = firstFamily(stack).toLowerCase()
  return TERMINAL_FONTS.find((x) => x.family.toLowerCase() === f) ?? null
}

/** Common sizes for the size picker (any 8-32 can still be typed). */
export const FONT_SIZES = [11, 12, 13, 14, 15, 16, 18, 20] as const
