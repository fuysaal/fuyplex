import type { Terminal } from '@xterm/xterm'
import { Unicode11Addon } from '@xterm/addon-unicode11'

/**
 * Emoji made of several characters (families, flags, skin tones) are drawn as one picture,
 * but keep the width the shell counts for their parts: a terminal that counts them as one
 * puts the cursor in the wrong place on every line with such an emoji.
 */

type Provider = Parameters<Terminal['unicode']['register']>[0]

/** Newer emoji than the table of the addon; flags' letters are narrow. */
const NEWER = /^(?!\p{Regional_Indicator})\p{Emoji_Presentation}$/u
/** A character that joins others into one emoji. */
const JOINS = (cp: number): boolean =>
  cp === 0x200d ||
  cp === 0xfe0f ||
  (cp >= 0x1f1e6 && cp <= 0x1f1ff) ||
  (cp >= 0x1f3fb && cp <= 0x1f3ff)

/** Shells (program or label) that place the cursor by the widths of the Windows console. */
const CONSOLE_SHELL = /powershell|pwsh|command prompt|(^|[\\/])cmd(\.exe)?$/i

const TONE = '(?:\\p{Emoji_Modifier}|\\ufe0f)?'
const SEQUENCE = new RegExp(
  '\\p{Regional_Indicator}{2}|[0-9#*]\\ufe0f\\u20e3|\\p{L}\\p{M}+|' +
    `\\p{Extended_Pictographic}${TONE}(?:\\u200d\\p{Extended_Pictographic}${TONE})*`,
  'gu'
)

/** Ranges of `text` that are one emoji made of several characters. */
export function emojiRanges(text: string): [number, number][] {
  const out: [number, number][] = []
  for (const m of text.matchAll(SEQUENCE))
    if ([...m[0]].length > 1) out.push([m.index, m.index + m[0].length])
  return out
}

/**
 * Sets the widths of characters. The returned function takes the Windows shell that started:
 * the Windows console gives every part of an emoji its own cell, Linux does not.
 */
export function loadEmoji(t: Terminal): (shell: string | undefined) => void {
  let base: Provider | null = null
  new Unicode11Addon().activate({
    unicode: { register: (p: Provider) => (base = p) }
  } as unknown as Terminal)
  const table = base! as Provider & {
    charProperties(cp: number, preceding: number): number
  }
  // Joining costs a little on every drawn line, so it starts with the first such emoji.
  let joining = false
  const add = (version: string, wcwidth: Provider['wcwidth'], joins: typeof JOINS): void => {
    const provider = {
      version,
      wcwidth,
      charProperties: (cp: number, preceding: number): number => {
        if (!joining && cp >= 0x300 && joins(cp)) {
          joining = true
          queueMicrotask(() => t.registerCharacterJoiner(emojiRanges))
        }
        return table.charProperties.call(provider, cp, preceding)
      }
    }
    t.unicode.register(provider as Provider)
  }
  const linux = (cp: number): 0 | 1 | 2 => {
    const w = table.wcwidth(cp)
    return w === 1 && cp >= 0x1f000 && NEWER.test(String.fromCodePoint(cp)) ? 2 : w
  }
  const console = (cp: number): 0 | 1 | 2 => {
    if (cp >= 0x1f1e6 && cp <= 0x1f1ff) return 2
    return cp >= 0x300 && table.wcwidth(cp) === 0 ? 1 : linux(cp)
  }
  add('fuyplex', linux, JOINS)
  // A mark in a cell of its own is joined to its letter too.
  add('fuyplex-console', console, (cp) => JOINS(cp) || table.wcwidth(cp) === 0)
  t.unicode.activeVersion = 'fuyplex'
  return (shell) => {
    t.unicode.activeVersion = CONSOLE_SHELL.test(shell ?? '') ? 'fuyplex-console' : 'fuyplex'
  }
}
