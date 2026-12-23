import { describe, it, expect } from 'vitest'
import {
  DEFAULT_KEYBINDINGS,
  ctrlHeld,
  normalizeChord,
  matchAction,
  mergeBindings,
  type Action,
  type KeyEventLike
} from '../../src/renderer/src/keys/keybindings'

const ev = (
  key: string,
  m: Partial<Record<'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey', boolean>> = {}
): KeyEventLike => ({
  key,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  metaKey: false,
  ...m
})

describe('normalizeChord', () => {
  it('orders modifiers and lowercases key', () => {
    expect(normalizeChord(ev('ArrowRight', { ctrlKey: true, shiftKey: true }))).toBe(
      'ctrl+shift+arrowright'
    )
    expect(
      normalizeChord(ev('x', { metaKey: true, altKey: true, shiftKey: true, ctrlKey: true }))
    ).toBe('ctrl+alt+shift+meta+x')
  })
  it('uses plain lowercase', () => {
    expect(normalizeChord(ev('I', { ctrlKey: true }))).toBe('ctrl+i')
  })
  it('bare modifier matches nothing', () => {
    for (const k of ['Control', 'Shift', 'Alt', 'Meta']) {
      expect(matchAction(DEFAULT_KEYBINDINGS, ev(k, { ctrlKey: true, shiftKey: true }))).toBeNull()
    }
  })
})

describe('defaults', () => {
  it('zoom.in on = and +', () => {
    expect(matchAction(DEFAULT_KEYBINDINGS, ev('=', { ctrlKey: true }))).toBe('zoom.in')
    expect(matchAction(DEFAULT_KEYBINDINGS, ev('+', { ctrlKey: true }))).toBe('zoom.in')
    expect(matchAction(DEFAULT_KEYBINDINGS, ev('+', { ctrlKey: true, shiftKey: true }))).toBe(
      'zoom.in'
    )
  })
  it('covers spec rows', () => {
    const m = (k: string, o = {}): Action | null => matchAction(DEFAULT_KEYBINDINGS, ev(k, o))
    expect(m('t', { ctrlKey: true })).toBe('tab.new')
    expect(m('ArrowRight', { ctrlKey: true, shiftKey: true })).toBe('pane.splitRight')
    expect(m('ArrowDown', { ctrlKey: true, shiftKey: true })).toBe('pane.splitDown')
    expect(m('w', { ctrlKey: true })).toBe('pane.close')
    expect(m('ArrowUp', { altKey: true })).toBe('pane.focusUp')
    expect(m('ArrowLeft', { ctrlKey: true, altKey: true })).toBe('pane.resizeLeft')
    expect(m('Tab', { ctrlKey: true })).toBe('tab.next')
    expect(m('Tab', { ctrlKey: true, shiftKey: true })).toBe('tab.prev')
    expect(m('9', { ctrlKey: true })).toBe('tab.goto9')
    expect(m('k', { ctrlKey: true })).toBe('palette.open')
    expect(m('b', { ctrlKey: true })).toBe('sidebar.toggle')
    expect(m('C', { ctrlKey: true, shiftKey: true })).toBe('term.copy')
    expect(m('V', { ctrlKey: true, shiftKey: true })).toBe('term.paste')
    expect(m('f', { ctrlKey: true })).toBe('term.find')
    expect(m('-', { ctrlKey: true })).toBe('zoom.out')
    expect(m('0', { ctrlKey: true })).toBe('zoom.reset')
    expect(m(',', { ctrlKey: true })).toBe('settings.open')
  })
})

describe('mergeBindings', () => {
  it('null removes default, new adds', () => {
    const r = mergeBindings({ 'ctrl+shift+arrowright': null, 'ctrl+d': 'pane.splitRight' })
    expect(r['ctrl+shift+arrowright']).toBeUndefined()
    expect(r['ctrl+d']).toBe('pane.splitRight')
    expect(r['ctrl+t']).toBe('tab.new')
  })
  it('ignores invalid entries', () => {
    const r = mergeBindings({ 'ctrl+d': 'nope', 'ctrl+e': 5 })
    expect(r['ctrl+d']).toBeUndefined()
    expect(r['ctrl+e']).toBeUndefined()
  })
  it('non-object returns defaults', () => {
    expect(mergeBindings(null)).toEqual(DEFAULT_KEYBINDINGS)
    expect(mergeBindings([1])).toEqual(DEFAULT_KEYBINDINGS)
  })
})

describe('mergeBindings canonicalisation', () => {
  it('normalises case, modifier order and key aliases', () => {
    const m = mergeBindings({
      'Ctrl+D': 'tab.new',
      'shift+ctrl+e': 'pane.close',
      'Ctrl+Shift+Right': 'pane.focusRight',
      'alt+Left': 'pane.focusLeft',
      'ctrl+plus': 'zoom.in',
      'Ctrl+Shift+Down': null
    })
    expect(m['ctrl+d']).toBe('tab.new')
    expect(m['ctrl+shift+e']).toBe('pane.close')
    expect(m['ctrl+shift+arrowright']).toBe('pane.focusRight')
    expect(m['alt+arrowleft']).toBe('pane.focusLeft')
    expect(m['ctrl++']).toBe('zoom.in')
    expect(m['ctrl+shift+arrowdown']).toBeUndefined()
    expect(m['Ctrl+D']).toBeUndefined()
  })
})

describe('macOS: ⌘ is the shortcut key, Control goes to the terminal', () => {
  const ev = (
    k: string,
    m: Partial<Record<'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey', boolean>>
  ): KeyEventLike => ({
    key: k,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    ...m
  })
  it('⌘C, ⌘⇧T and ⌥⌘T map to the Ctrl chords', () => {
    expect(normalizeChord(ev('c', { metaKey: true }), true)).toBe('ctrl+c')
    expect(normalizeChord(ev('T', { metaKey: true, shiftKey: true }), true)).toBe('ctrl+shift+t')
    expect(normalizeChord(ev('t', { metaKey: true, altKey: true }), true)).toBe('ctrl+alt+t')
  })
  it('⌃C and ⌃K match no shortcut (the shell gets them)', () => {
    expect(normalizeChord(ev('c', { ctrlKey: true }), true)).toBe('control+c')
    expect(
      Object.hasOwn(DEFAULT_KEYBINDINGS, normalizeChord(ev('k', { ctrlKey: true }), true))
    ).toBe(false)
  })
  it('Windows and Linux are unchanged', () => {
    expect(normalizeChord(ev('c', { ctrlKey: true }), false)).toBe('ctrl+c')
    expect(normalizeChord(ev('t', { metaKey: true, altKey: true }), false)).toBe('alt+meta+t')
  })
})

describe('ctrlHeld', () => {
  it('is Ctrl everywhere, and Cmd only on macOS', () => {
    expect(ctrlHeld(ev('Enter', { ctrlKey: true }), false)).toBe(true)
    expect(ctrlHeld(ev('Enter', { ctrlKey: true }), true)).toBe(true)
    expect(ctrlHeld(ev('Enter', { metaKey: true }), true)).toBe(true)
    expect(ctrlHeld(ev('Enter', { metaKey: true }), false)).toBe(false)
    expect(ctrlHeld(ev('Enter'), true)).toBe(false)
  })
})
