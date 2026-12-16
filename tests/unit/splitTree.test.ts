import { describe, it, expect } from 'vitest'
import {
  splitPane,
  closePane,
  neighbor,
  resizePane,
  leaves,
  type Node
} from '../../src/renderer/src/layout/splitTree'

type Split = Extract<Node, { kind: 'split' }>
const ratioOf = (n: Node): number => (n as Split).ratio
const leaf = (id: string): Node => ({ kind: 'leaf', id })

// 2x2 grid: column of two rows, each row split side by side
const grid = (): Node => {
  let t: Node = leaf('tl')
  t = splitPane(t, 'tl', 'row', 'tr')
  t = splitPane(t, 'tl', 'column', 'bl')
  t = splitPane(t, 'tr', 'column', 'br')
  return t
}

describe('splitPane', () => {
  it('splits a single leaf', () => {
    expect(splitPane(leaf('a'), 'a', 'row', 'b')).toEqual({
      kind: 'split',
      dir: 'row',
      ratio: 0.5,
      a: leaf('a'),
      b: leaf('b')
    })
  })
  it('splits nested', () => {
    const t = splitPane(splitPane(leaf('a'), 'a', 'row', 'b'), 'b', 'column', 'c')
    expect(t).toEqual({
      kind: 'split',
      dir: 'row',
      ratio: 0.5,
      a: leaf('a'),
      b: { kind: 'split', dir: 'column', ratio: 0.5, a: leaf('b'), b: leaf('c') }
    })
    expect(leaves(t)).toEqual(['a', 'b', 'c'])
  })
})

describe('closePane', () => {
  it('collapses to sibling', () => {
    const t = splitPane(leaf('a'), 'a', 'row', 'b')
    expect(closePane(t, 'a')).toEqual(leaf('b'))
    expect(closePane(t, 'b')).toEqual(leaf('a'))
  })
  it('returns null for only leaf', () => {
    expect(closePane(leaf('a'), 'a')).toBeNull()
  })
})

describe('neighbor', () => {
  it('finds geometric neighbours in a 2x2 grid', () => {
    const t = grid()
    expect(neighbor(t, 'tr', 'left')).toBe('tl')
    expect(neighbor(t, 'tl', 'right')).toBe('tr')
    expect(neighbor(t, 'tl', 'down')).toBe('bl')
    expect(neighbor(t, 'br', 'up')).toBe('tr')
  })
  it('returns null at the edge', () => {
    const t = grid()
    expect(neighbor(t, 'tl', 'left')).toBeNull()
    expect(neighbor(t, 'tl', 'up')).toBeNull()
    expect(neighbor(t, 'br', 'right')).toBeNull()
    expect(neighbor(t, 'br', 'down')).toBeNull()
  })
})

describe('resizePane', () => {
  it('adjusts ratio and clamps to [0.1, 0.9]', () => {
    const t = splitPane(leaf('a'), 'a', 'row', 'b')
    expect(ratioOf(resizePane(t, 'a', 'right', 0.1))).toBeCloseTo(0.6)
    expect(ratioOf(resizePane(t, 'a', 'left', 0.1))).toBeCloseTo(0.4)
    expect(ratioOf(resizePane(t, 'a', 'right', 5))).toBe(0.9)
    expect(ratioOf(resizePane(t, 'a', 'left', 5))).toBe(0.1)
  })
  it('uses nearest ancestor matching the axis', () => {
    const t = splitPane(splitPane(leaf('a'), 'a', 'row', 'b'), 'b', 'column', 'c')
    const r = resizePane(t, 'c', 'right', 0.2) as Split
    expect(r.ratio).toBeCloseTo(0.7)
    expect(ratioOf(r.b)).toBe(0.5)
    const d = resizePane(t, 'c', 'down', 0.2) as Split
    expect(d.ratio).toBe(0.5)
    expect(ratioOf(d.b)).toBeCloseTo(0.7)
  })
  it('returns tree unchanged without matching ancestor', () => {
    const t = splitPane(leaf('a'), 'a', 'row', 'b')
    expect(resizePane(t, 'a', 'down', 0.1)).toBe(t)
  })
})
