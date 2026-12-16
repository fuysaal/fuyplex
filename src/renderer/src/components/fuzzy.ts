const WORD_SEP = ' -_./@:'

/** Turkish lowercasing maps 'I' to dotless 'ı'; fold it back so ASCII queries match. */
const fold = (s: string): string => s.toLocaleLowerCase('tr').replaceAll('ı', 'i')

/** Subsequence match, case-insensitive (Turkish locale). Higher = better; null = no match. */
export function fuzzyScore(query: string, text: string): number | null {
  const q = fold(query)
  const t = fold(text)
  let score = 0
  let ti = 0
  let prev = -2
  for (const ch of q) {
    const i = t.indexOf(ch, ti)
    if (i < 0) return null
    score += 1
    if (i === prev + 1) score += 5
    if (i === 0 || WORD_SEP.includes(t[i - 1])) score += 8
    score -= i - ti // skipped characters (leading gap included)
    prev = i
    ti = i + 1
  }
  return score
}
