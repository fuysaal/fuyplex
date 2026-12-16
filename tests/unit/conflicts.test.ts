import { describe, expect, it } from 'vitest'
import {
  bindChord,
  chordsOf,
  findConflict,
  unbindChord
} from '../../src/renderer/src/keys/conflicts'
import { defaultBindings } from '../../src/shared/actions'

describe('findConflict', () => {
  const b = defaultBindings()
  it('reports the owning action of a taken chord', () => {
    expect(findConflict(b, 'ctrl+t', 'pane.splitRight')).toBe('tab.new')
  })
  it('is null for a free chord or one the action already owns', () => {
    expect(findConflict(b, 'ctrl+shift+q', 'tab.new')).toBeNull()
    expect(findConflict(b, 'ctrl+t', 'tab.new')).toBeNull()
  })
  it('does not see inherited object keys as bound', () => {
    expect(findConflict(b, 'constructor', 'tab.new')).toBeNull()
  })
})

describe('bindChord / unbindChord', () => {
  it('adds a free chord without touching the input', () => {
    const b = defaultBindings()
    const n = bindChord(b, 'tab.new', 'ctrl+shift+q')
    expect(n['ctrl+shift+q']).toBe('tab.new')
    expect(n['ctrl+t']).toBe('tab.new')
    expect(b['ctrl+shift+q']).toBeUndefined()
  })
  it('refuses to steal without confirmation', () => {
    const b = defaultBindings()
    expect(bindChord(b, 'pane.splitRight', 'ctrl+t')).toBe(b)
  })
  it('steals when told to, removing it from the other action', () => {
    const n = bindChord(defaultBindings(), 'pane.splitRight', 'ctrl+t', { steal: true })
    expect(n['ctrl+t']).toBe('pane.splitRight')
    expect(chordsOf(n, 'tab.new')).toEqual([])
  })
  it('replaces one of the action chords', () => {
    const n = bindChord(defaultBindings(), 'tab.new', 'ctrl+shift+q', { replacing: 'ctrl+t' })
    expect(chordsOf(n, 'tab.new')).toEqual(['ctrl+shift+q'])
  })
  it('unbinds a chord', () => {
    expect(unbindChord(defaultBindings(), 'ctrl+t')['ctrl+t']).toBeUndefined()
  })
})
