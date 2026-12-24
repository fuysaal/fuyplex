import { describe, expect, it } from 'vitest'
import { openWhere } from '../../src/renderer/src/openWhere'
import { placeMenu } from '../../src/renderer/src/menuPlace'
import { softNewline } from '../../src/renderer/src/softNewline'

describe('openWhere', () => {
  it('follows the setting, and Ctrl does the other one', () => {
    expect(openWhere(false, 'tab')).toBe('tab')
    expect(openWhere(true, 'tab')).toBe('split')
    expect(openWhere(false, 'split')).toBe('split')
    expect(openWhere(true, 'split')).toBe('tab')
  })
})

describe('placeMenu', () => {
  const view = { w: 1000, h: 600 }
  it('stays at the point when there is room', () => {
    expect(placeMenu({ x: 50, y: 100 }, { w: 170, h: 200 }, view)).toEqual({ left: 50, top: 100 })
  })
  it('opens above the point near the bottom, and moves left at the right edge', () => {
    expect(placeMenu({ x: 990, y: 550 }, { w: 170, h: 200 }, view)).toEqual({ left: 826, top: 350 })
  })
  it('stays inside the window when it fits neither below nor above', () => {
    expect(placeMenu({ x: 50, y: 300 }, { w: 170, h: 500 }, view)).toEqual({ left: 50, top: 96 })
    expect(placeMenu({ x: 50, y: 300 }, { w: 170, h: 900 }, view).top).toBe(4)
  })
})

describe('softNewline', () => {
  it('pastes a line break where the program accepts pastes', () => {
    expect(softNewline({ bracketedPaste: true, conpty: true })).toBe('\x1b[200~\r\x1b[201~')
  })
  it('sends a Shift+Enter key record to a Windows console shell', () => {
    expect(softNewline({ bracketedPaste: false, conpty: true })).toBe('\x1b[13;28;13;1;16;1_')
  })
  it('falls back to Enter elsewhere', () => {
    expect(softNewline({ bracketedPaste: false, conpty: false })).toBeNull()
  })
})
