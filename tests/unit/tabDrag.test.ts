import { describe, it, expect } from 'vitest'
import { isAway, placeAt } from '../../src/renderer/src/layout/tabDrag'

const boxes = [
  { left: 0, width: 100 },
  { left: 100, width: 60 },
  { left: 160, width: 200 }
]

describe('placeAt', () => {
  it('stays until the pointer passes the middle of a neighbour', () => {
    expect(placeAt(boxes, 0, 50)).toBeNull()
    expect(placeAt(boxes, 0, 129)).toBeNull()
    expect(placeAt(boxes, 0, 131)).toBe(1)
    expect(placeAt(boxes, 2, 140)).toBeNull()
    expect(placeAt(boxes, 2, 120)).toBe(1)
  })
  it('a fast drag skips several places and ends at the edges', () => {
    expect(placeAt(boxes, 0, 900)).toBe(2)
    expect(placeAt(boxes, 2, -50)).toBe(0)
  })
})

describe('isAway', () => {
  const win = { width: 1000, height: 700 }
  it('near the bar the tab stays; outside or well below it is taken off', () => {
    expect(isAway({ x: 500, y: 20 }, win, 40)).toBe(false)
    expect(isAway({ x: 500, y: 119 }, win, 40)).toBe(false)
    expect(isAway({ x: 500, y: 120 }, win, 40)).toBe(true)
    expect(isAway({ x: -1, y: 20 }, win, 40)).toBe(true)
    expect(isAway({ x: 1000, y: 20 }, win, 40)).toBe(true)
    expect(isAway({ x: 500, y: -1 }, win, 40)).toBe(true)
  })
})
