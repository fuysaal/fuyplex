import { describe, it, expect } from 'vitest'
import {
  ACTIONS,
  canonicalizeChord,
  defaultBindings,
  diffBindings,
  isAction,
  isCanonicalChord,
  mergeBindings
} from '../../src/shared/actions'

describe('ACTIONS registry', () => {
  it('has unique ids and non-empty labels', () => {
    const ids = ACTIONS.map((a) => a.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const a of ACTIONS) expect(a.label.trim()).not.toBe('')
  })
  it('every default chord is canonical', () => {
    for (const a of ACTIONS)
      for (const c of a.defaults) {
        expect(canonicalizeChord(c)).toBe(c)
        expect(isCanonicalChord(c)).toBe(true)
      }
  })
  it('no default chord is shared by two actions', () => {
    const all = ACTIONS.flatMap((a) => a.defaults)
    expect(new Set(all).size).toBe(all.length)
  })
  it('ctrl+r is not bound by default', () => {
    expect(defaultBindings()['ctrl+r']).toBeUndefined()
  })
  it('includes the new actions with their spec chords', () => {
    const d = defaultBindings()
    expect(d['alt+enter']).toBe('window.toggleFullscreen')
    expect(d['ctrl+alt+enter']).toBe('pane.toggleZoom')
    expect(d['ctrl+c']).toBe('term.copy')
    expect(d['ctrl+shift+c']).toBe('term.copy')
    expect(d['ctrl+v']).toBe('term.paste')
    expect(d['ctrl+shift+v']).toBe('term.paste')
    expect(d['ctrl+shift+w']).toBe('tab.close')
    expect(d['f2']).toBe('tab.rename')
    expect(d['ctrl+shift+a']).toBe('term.selectAll')
    expect(d['shift+pageup']).toBe('term.pageUp')
    expect(d['shift+pagedown']).toBe('term.pageDown')
    expect(d['ctrl+home']).toBe('term.scrollTop')
    expect(d['ctrl+end']).toBe('term.scrollBottom')
  })
  it('keeps existing ids stable', () => {
    for (const id of ['zoom.in', 'zoom.out', 'zoom.reset', 'tab.goto9', 'palette.open'])
      expect(isAction(id)).toBe(true)
    expect(isAction('nope')).toBe(false)
  })
})

describe('isCanonicalChord', () => {
  it('rejects empty, non-canonical and modifier-only chords', () => {
    expect(isCanonicalChord('')).toBe(false)
    expect(isCanonicalChord('Ctrl+D')).toBe(false)
    expect(isCanonicalChord('shift+ctrl+d')).toBe(false)
    expect(isCanonicalChord('ctrl+right')).toBe(false)
    expect(isCanonicalChord('ctrl+shift')).toBe(false)
    expect(isCanonicalChord('ctrl+d')).toBe(true)
    expect(isCanonicalChord('ctrl++')).toBe(true)
  })
  it('rejects dead chords: trailing plus, unknown key names', () => {
    expect(isCanonicalChord('ctrl+')).toBe(false)
    expect(isCanonicalChord('ctrl+shift+')).toBe(false)
    expect(isCanonicalChord('+')).toBe(true)
    expect(isCanonicalChord('ctrl+shift++')).toBe(true)
    expect(isCanonicalChord('ctrl+nope')).toBe(false)
    expect(isCanonicalChord('ctrl+f0')).toBe(false)
    expect(isCanonicalChord('ctrl+f25')).toBe(false)
    expect(isCanonicalChord('f24')).toBe(true)
    expect(isCanonicalChord('ctrl+;')).toBe(true)
    expect(isCanonicalChord('ctrl+space')).toBe(true)
    expect(isCanonicalChord('ctrl+pagedown')).toBe(true)
  })
  it('does not resolve prototype keys as aliases', () => {
    expect(canonicalizeChord('ctrl+constructor')).toBe('ctrl+constructor')
    expect(canonicalizeChord('ctrl+__proto__')).toBe('ctrl+__proto__')
    expect(isCanonicalChord('ctrl+constructor')).toBe(false)
    expect(isCanonicalChord('ctrl+__proto__')).toBe(false)
    expect(isCanonicalChord('ctrl+tostring')).toBe(false)
  })
  it('mergeBindings ignores non-canonical user chords', () => {
    const m = mergeBindings({ 'ctrl+': 'tab.new', 'ctrl+nope': 'tab.new' })
    expect(m['ctrl+']).toBeUndefined()
    expect(m['ctrl+nope']).toBeUndefined()
  })
})

describe('diffBindings', () => {
  it('defaults diff to empty', () => {
    expect(diffBindings(defaultBindings())).toEqual({})
  })
  it('removed default becomes null, added and changed chords kept', () => {
    const eff = defaultBindings()
    delete eff['ctrl+t']
    eff['ctrl+d'] = 'pane.splitRight'
    eff['ctrl+b'] = 'tab.new'
    expect(diffBindings(eff)).toEqual({
      'ctrl+t': null,
      'ctrl+d': 'pane.splitRight',
      'ctrl+b': 'tab.new'
    })
  })
  it('mergeBindings(diff) round-trips', () => {
    const eff = defaultBindings()
    delete eff['ctrl+w']
    eff['ctrl+shift+d'] = 'pane.splitDown'
    eff['f2'] = 'term.find'
    expect(mergeBindings(diffBindings(eff))).toEqual(eff)
  })
})
