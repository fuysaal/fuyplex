import { firstFamily } from '../../shared/fonts'

/**
 * xterm measures the cell size when the font is set, so a bundled font must be
 * loaded first (they load on first use). Never waits more than 1 s; a font that is
 * not there at all resolves at once and the fallback is used.
 */
export function ensureFont(stack: string): Promise<void> {
  const fam = firstFamily(stack)
  if (!fam || !document.fonts) return Promise.resolve()
  const q = `'${fam.replace(/'/g, '')}'`
  const load = Promise.all([
    document.fonts.load(`14px ${q}`, 'aĞş'),
    document.fonts.load(`bold 14px ${q}`, 'aĞş')
  ]).then(
    () => undefined,
    () => undefined
  )
  return Promise.race([load, new Promise<void>((r) => setTimeout(r, 1000))])
}
