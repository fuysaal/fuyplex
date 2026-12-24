import { describe, expect, it, vi } from 'vitest'
import { dropBounds, onStrip, TabMoves } from '../../src/main/tabMoves'

const area = { x: 0, y: 0, width: 1920, height: 1040 }

describe('dropBounds', () => {
  it('puts the tab strip under the pointer and keeps the size', () => {
    const b = dropBounds({ x: 0, y: 0, width: 900, height: 600 }, { x: 600, y: 300 }, area)
    expect(b).toEqual({ x: 480, y: 280, width: 900, height: 600 })
    expect(onStrip(b, { x: 600, y: 300 })).toBe(true)
  })
  it('stays on the screen, also on one left of the main one', () => {
    const from = { x: 0, y: 0, width: 900, height: 600 }
    expect(dropBounds(from, { x: 1900, y: 1030 }, area)).toMatchObject({ x: 1020, y: 440 })
    const left = { x: -1280, y: 0, width: 1280, height: 500 }
    expect(dropBounds(from, { x: -1279, y: 2 }, left)).toEqual({
      x: -1280,
      y: 0,
      width: 900,
      height: 500
    })
  })
})

describe('TabMoves', () => {
  const setup = (
    at: number | null
  ): {
    moves: TabMoves
    handOver: ReturnType<typeof vi.fn>
    open: ReturnType<typeof vi.fn>
    deliver: ReturnType<typeof vi.fn>
  } => {
    const handOver = vi.fn()
    const open = vi.fn(() => 7)
    const deliver = vi.fn()
    const moves = new TabMoves({
      manager: { hold: vi.fn(() => true), handOver, claim: vi.fn() },
      windowAt: () => at,
      open,
      deliver
    })
    return { moves, handOver, open, deliver }
  }
  const tab = { tab: { id: 't' } }

  it('opens a window and hands the tab out once, only to it', () => {
    const { moves, handOver } = setup(null)
    expect(moves.move(1, ['s'], tab, { x: 1, y: 1 }, false)).toBe('moved')
    expect(handOver).toHaveBeenCalledWith(['s'], 7)
    expect(moves.take(8)).toBeNull()
    expect(moves.take(7)).toBe(tab)
    expect(moves.take(7)).toBeNull()
  })
  it('joins a window whose strip it is dropped on', () => {
    const { moves, handOver, open, deliver } = setup(3)
    expect(moves.move(1, ['s'], tab, { x: 1, y: 1 }, true)).toBe('moved')
    expect(open).not.toHaveBeenCalled()
    expect(handOver).toHaveBeenCalledWith(['s'], 3)
    expect(deliver).toHaveBeenCalledWith(3, tab)
  })
  it('leaves the only tab where it is without a target (menu or empty desktop)', () => {
    const { moves, handOver, open } = setup(null)
    expect(moves.move(1, ['s'], tab, { x: 1, y: 1 }, true)).toBe('only-tab')
    expect(moves.move(1, ['s'], tab, null, true)).toBe('only-tab')
    expect(open).not.toHaveBeenCalled()
    expect(handOver).not.toHaveBeenCalled()
  })
})
