import { ACCENT_PRESETS, accentTokens, contrast, isAccent } from '../../src/shared/accent'

const SURFACES = { dark: ['#141414', '#2c2c2f'], light: ['#ffffff', '#ececef'] }

test.each(['dark', 'light'] as const)(
  'every preset and a custom colour stay readable (%s)',
  (theme) => {
    for (const v of [...Object.keys(ACCENT_PRESETS), '#ffff00', '#000080', '#00ff00']) {
      const t = accentTokens(v, theme)
      expect(contrast('#ffffff', t['--accent-fill']), `${v} fill`).toBeGreaterThanOrEqual(4.5)
      expect(contrast('#ffffff', t['--accent-fill-hover']), `${v} hover`).toBeGreaterThanOrEqual(
        4.5
      )
      for (const bg of SURFACES[theme])
        expect(contrast(t['--accent-text'], bg), `${v} text on ${bg}`).toBeGreaterThanOrEqual(4.5)
    }
  }
)

test('accent values', () => {
  expect(isAccent('steel')).toBe(true)
  expect(isAccent('#12abEF')).toBe(true)
  expect(isAccent('#12ab')).toBe(false)
  expect(isAccent('red; background:url(x)')).toBe(false)
  // An unknown value falls back to the default.
  expect(accentTokens('nope', 'dark')).toEqual(accentTokens('steel', 'dark'))
})
