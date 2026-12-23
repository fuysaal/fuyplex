import { expect, test } from 'vitest'
import { emojiRanges, loadEmoji } from '../../src/renderer/src/emoji'

const parts = (s: string): string[] => emojiRanges(s).map(([a, b]) => s.slice(a, b))

test('finds emoji made of several characters, and nothing else', () => {
  expect(parts('a 👨‍👩‍👧‍👦 b 🇹🇷🇩🇪 c 👍🏽 d ❤️ e 1️⃣ f 🏳️‍🌈')).toEqual([
    '👨‍👩‍👧‍👦',
    '🇹🇷',
    '🇩🇪',
    '👍🏽',
    '❤️',
    '1️⃣',
    '🏳️‍🌈'
  ])
  expect(parts('e\u0301')).toEqual(['e\u0301'])
  expect(parts('plain 123 #1 * ğüşıöç 漢字 😀😀 ✅ © é')).toEqual([])
})

test('widths are the ones the shell counts; joining starts with the first such emoji', async () => {
  let joiners = 0
  type P = {
    version: string
    wcwidth(cp: number): number
    charProperties(cp: number, before: number): number
  }
  const all = new Map<string, P>()
  const unicode = { register: (x: P) => void all.set(x.version, x), activeVersion: '' }
  const widthsFor = loadEmoji({ unicode, registerCharacterJoiner: () => ++joiners } as never)
  let p = all.get(unicode.activeVersion)!
  const w = (s: string): number => [...s].reduce((n, c) => n + p.wcwidth(c.codePointAt(0)!), 0)
  // As wcwidth of glibc counts them.
  expect(['a', 'ğ', '漢', '😀', '✅', '🫨', '👨‍👩‍👧‍👦', '🇹🇷', '👍🏽', '❤️', '─', '\ue0b0'].map(w)).toEqual([
    1, 1, 2, 2, 2, 2, 8, 2, 4, 1, 1, 1
  ])
  for (const c of 'plain 😀 漢') p.charProperties(c.codePointAt(0)!, 0)
  await Promise.resolve()
  expect(joiners).toBe(0)
  for (const c of '👩‍💻👩‍💻') p.charProperties(c.codePointAt(0)!, 0)
  await Promise.resolve()
  expect(joiners).toBe(1)

  // The Windows console gives every part a cell; WSL and Git Bash count like Linux.
  for (const shell of [
    'C:\\Windows\\System32\\cmd.exe',
    'PowerShell 7',
    'powershell.exe (Admin)'
  ]) {
    widthsFor(shell)
    p = all.get(unicode.activeVersion)!
    expect(['a', '漢', '👨‍👩‍👧‍👦', '👩‍💻', '🇹🇷', '👍🏽', '❤️', '🏳️‍🌈', '1️⃣', 'e\u0301', '🫨'].map(w)).toEqual([
      1, 2, 11, 5, 4, 4, 2, 5, 3, 2, 2
    ])
  }
  for (const shell of ['WSL: Ubuntu', 'Git Bash', undefined]) {
    widthsFor(shell)
    expect(unicode.activeVersion).toBe('fuyplex')
  }
})
