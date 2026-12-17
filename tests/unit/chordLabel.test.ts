import { describe, expect, it } from 'vitest'
import { chordLabel, chordParts, modifierHint } from '../../src/renderer/src/keys/chordLabel'

describe('chordParts', () => {
  it('formats modifiers and letters', () => {
    expect(chordParts('ctrl+t')).toEqual(['Ctrl', 'T'])
    expect(chordParts('ctrl+alt+shift+meta+k')).toEqual(['Ctrl', 'Alt', 'Shift', 'Win', 'K'])
  })
  it('formats arrows and named keys', () => {
    expect(chordParts('ctrl+shift+arrowright')).toEqual(['Ctrl', 'Shift', '→'])
    expect(chordParts('alt+arrowleft')).toEqual(['Alt', '←'])
    expect(chordParts('alt+arrowup')).toEqual(['Alt', '↑'])
    expect(chordParts('alt+arrowdown')).toEqual(['Alt', '↓'])
    expect(chordParts('alt+enter')).toEqual(['Alt', 'Enter'])
    expect(chordParts('ctrl+tab')).toEqual(['Ctrl', 'Tab'])
    expect(chordParts('shift+pageup')).toEqual(['Shift', 'PgUp'])
    expect(chordParts('shift+pagedown')).toEqual(['Shift', 'PgDn'])
    expect(chordParts('ctrl+home')).toEqual(['Ctrl', 'Home'])
    expect(chordParts('ctrl+end')).toEqual(['Ctrl', 'End'])
    expect(chordParts('escape')).toEqual(['Esc'])
    expect(chordParts('ctrl+space')).toEqual(['Ctrl', 'Space'])
  })
  it('formats F-keys and digits', () => {
    expect(chordParts('f2')).toEqual(['F2'])
    expect(chordParts('ctrl+f12')).toEqual(['Ctrl', 'F12'])
    expect(chordParts('ctrl+1')).toEqual(['Ctrl', '1'])
  })
  it('keeps the plus key as +', () => {
    expect(chordParts('ctrl++')).toEqual(['Ctrl', '+'])
    expect(chordParts('ctrl+shift++')).toEqual(['Ctrl', 'Shift', '+'])
    expect(chordParts('+')).toEqual(['+'])
    expect(chordParts('ctrl+=')).toEqual(['Ctrl', '='])
    expect(chordParts('ctrl+,')).toEqual(['Ctrl', ','])
  })
  it('joins into a label', () => {
    expect(chordLabel('ctrl+shift+arrowdown')).toBe('Ctrl+Shift+↓')
  })
})

describe('chordParts per platform', () => {
  it('macOS shows ⌘ ⌥ ⇧; Linux calls the logo key Super', () => {
    expect(chordParts('ctrl+shift+t', 'darwin')).toEqual(['⌘', '⇧', 'T'])
    expect(chordParts('alt+meta+t', 'linux')).toEqual(['Alt', 'Super', 'T'])
    expect(chordParts('alt+meta+t', 'win32')).toEqual(['Alt', 'Win', 'T'])
  })
})

describe('modifierHint', () => {
  it('names the modifier keys of each platform', () => {
    expect(modifierHint('win32')).toBe('Add Ctrl, Alt or Win')
    expect(modifierHint('linux')).toBe('Add Ctrl, Alt or Super')
    expect(modifierHint('darwin')).toBe('Add ⌘, ⌥ or ⌃')
  })
})
