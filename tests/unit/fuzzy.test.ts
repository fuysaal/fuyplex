import { expect, test } from 'vitest'
import { fuzzyScore } from '../../src/renderer/src/components/fuzzy'

test('consecutive and word-start matches score higher', () => {
  const a = fuzzyScore('prd', 'prod-db')
  const b = fuzzyScore('prd', 'apr-d')
  expect(a).not.toBeNull()
  expect(b).not.toBeNull()
  expect(a!).toBeGreaterThan(b!)
})

test('non-subsequence returns null', () => {
  expect(fuzzyScore('xyz', 'prod')).toBeNull()
})

test('Turkish-aware case folding', () => {
  expect(fuzzyScore('istanbul', 'İstanbul-sunucu')).not.toBeNull()
  expect(fuzzyScore('IŞIK', 'ışık-sunucu')).not.toBeNull()
})

test('empty query matches everything', () => {
  expect(fuzzyScore('', 'anything')).toBe(0)
})

test('ASCII query matches capital I (tr dotless folding)', () => {
  expect(fuzzyScore('infra', 'Infra')).not.toBeNull()
  expect(fuzzyScore('Infra', 'infra-1')).not.toBeNull()
  expect(fuzzyScore('istanbul', 'İstanbul')).not.toBeNull()
})
