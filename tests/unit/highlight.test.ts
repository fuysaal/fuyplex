import { expect, test } from 'vitest'
import { findMatches } from '../../src/renderer/src/highlight'
import {
  DEFAULT_HIGHLIGHTS,
  isHighlightRule,
  isHighlightRules,
  ruleMatcher
} from '../../src/shared/features'

const rules = DEFAULT_HIGHLIGHTS.map(ruleMatcher)

test('default rules find errors, warnings, successes and addresses', () => {
  const line = 'ERROR: connect to 10.0.0.5:22 refused; warning: done'
  const m = findMatches(line, rules).map((x) => [line.slice(x.start, x.end), x.rule])
  expect(m).toEqual([
    ['ERROR', 0],
    ['10.0.0.5:22', 3],
    ['refused', 0],
    ['warning', 1],
    ['done', 2]
  ])
  // Whole words only: "errors" and "terror" stay plain.
  expect(findMatches('terror errors', rules)).toEqual([])
})

test('overlaps go to the earlier rule; plain text is matched literally', () => {
  const plain = ruleMatcher({ pattern: 'a.b', regex: false, color: 'red', notify: false })
  expect(findMatches('axb a.b', [plain]).map((m) => m.start)).toEqual([4])
  const both = [
    ruleMatcher({ pattern: 'fail', regex: false, color: 'red', notify: false }),
    rules[0]
  ]
  expect(findMatches('failed', both)).toEqual([{ start: 0, end: 4, rule: 0 }])
})

test('rules are validated: bad or empty-matching regexes are refused', () => {
  expect(isHighlightRule({ pattern: '(', regex: true, color: 'red', notify: false })).toBe(false)
  expect(isHighlightRule({ pattern: 'a*', regex: true, color: 'red', notify: false })).toBe(false)
  expect(isHighlightRule({ pattern: 'x', regex: false, color: 'pink', notify: false })).toBe(false)
  expect(isHighlightRules(DEFAULT_HIGHLIGHTS)).toBe(true)
  expect(isHighlightRules(new Array(51).fill(DEFAULT_HIGHLIGHTS[0]))).toBe(false)
})
