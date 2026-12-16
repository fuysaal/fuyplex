import { describe, it, expect } from 'vitest'
import { tabsReducer, type Tab, type TabsState } from '../../src/renderer/src/layout/tabs'

const tab = (id: string): Tab => ({
  id,
  title: id,
  root: { kind: 'leaf', id: id + 'p' },
  focused: id + 'p',
  zoomed: null,
  userTitle: false
})
const three = (): TabsState => ({ tabs: [tab('t1'), tab('t2'), tab('t3')], active: 't2' })

describe('tabsReducer', () => {
  it('open appends and activates', () => {
    const s = tabsReducer({ tabs: [], active: null }, { type: 'open', tab: tab('t1') })
    const s2 = tabsReducer(s, { type: 'open', tab: tab('t2') })
    expect(s2.tabs.map((t) => t.id)).toEqual(['t1', 't2'])
    expect(s2.active).toBe('t2')
  })
  it('close active activates same index, or previous if last', () => {
    expect(tabsReducer(three(), { type: 'close', id: 't2' }).active).toBe('t3')
    expect(tabsReducer({ ...three(), active: 't3' }, { type: 'close', id: 't3' }).active).toBe('t2')
  })
  it('close inactive keeps active', () => {
    expect(tabsReducer(three(), { type: 'close', id: 't1' }).active).toBe('t2')
  })
  it('closing last tab empties state', () => {
    const s = tabsReducer({ tabs: [tab('t1')], active: 't1' }, { type: 'close', id: 't1' })
    expect(s).toEqual({ tabs: [], active: null })
  })
  it('activate, activateIndex, cycle', () => {
    expect(tabsReducer(three(), { type: 'activate', id: 't1' }).active).toBe('t1')
    expect(tabsReducer(three(), { type: 'activateIndex', index: 0 }).active).toBe('t1')
    expect(tabsReducer(three(), { type: 'activateIndex', index: 8 }).active).toBe('t3')
    expect(tabsReducer({ ...three(), active: 't3' }, { type: 'cycle', delta: 1 }).active).toBe('t1')
    expect(tabsReducer({ ...three(), active: 't1' }, { type: 'cycle', delta: -1 }).active).toBe(
      't3'
    )
  })
  it('rename', () => {
    const s = tabsReducer(three(), { type: 'rename', id: 't1', title: 'x' })
    expect(s.tabs[0].title).toBe('x')
  })
  it('split focuses new pane', () => {
    const s = tabsReducer(three(), { type: 'split', dir: 'row', newId: 'n' })
    const t = s.tabs[1]
    expect(t.focused).toBe('n')
    expect(t.root).toMatchObject({ kind: 'split', dir: 'row' })
  })
  it('closePane moves focus to sibling', () => {
    let s = tabsReducer(three(), { type: 'split', dir: 'row', newId: 'n' })
    s = tabsReducer(s, { type: 'closePane', paneId: 'n' })
    expect(s.tabs[1].root).toEqual({ kind: 'leaf', id: 't2p' })
    expect(s.tabs[1].focused).toBe('t2p')
  })
  it('closePane of last pane removes tab and activates neighbour', () => {
    const s = tabsReducer(three(), { type: 'closePane', paneId: 't2p' })
    expect(s.tabs.map((t) => t.id)).toEqual(['t1', 't3'])
    expect(s.active).toBe('t3')
  })
  it('focus and focusDir', () => {
    let s = tabsReducer(three(), { type: 'split', dir: 'row', newId: 'n' })
    s = tabsReducer(s, { type: 'focusDir', side: 'left' })
    expect(s.tabs[1].focused).toBe('t2p')
    s = tabsReducer(s, { type: 'focusDir', side: 'left' })
    expect(s.tabs[1].focused).toBe('t2p')
    s = tabsReducer(s, { type: 'focus', paneId: 'n' })
    expect(s.tabs[1].focused).toBe('n')
  })
  it('resize applies to active tab', () => {
    let s = tabsReducer(three(), { type: 'split', dir: 'row', newId: 'n' })
    s = tabsReducer(s, { type: 'resize', side: 'right', delta: 0.1 })
    expect((s.tabs[1].root as { ratio: number }).ratio).toBeCloseTo(0.6)
  })
  it('closePane in a background tab leaves active unchanged', () => {
    let s = three()
    s = {
      ...s,
      tabs: s.tabs.map((t) =>
        t.id === 't1'
          ? {
              ...t,
              root: {
                kind: 'split',
                dir: 'row',
                ratio: 0.5,
                a: { kind: 'leaf', id: 't1p' },
                b: { kind: 'leaf', id: 'x' }
              },
              focused: 'x'
            }
          : t
      )
    }
    s = tabsReducer(s, { type: 'closePane', paneId: 'x' })
    expect(s.active).toBe('t2')
    expect(s.tabs[0].root).toEqual({ kind: 'leaf', id: 't1p' })
    expect(s.tabs[0].focused).toBe('t1p')
  })
  it('closing only pane of a background tab removes it and keeps active', () => {
    const s = tabsReducer(three(), { type: 'closePane', paneId: 't1p' })
    expect(s.tabs.map((t) => t.id)).toEqual(['t2', 't3'])
    expect(s.active).toBe('t2')
  })
  it('closePane focus: nested focused pane goes to sibling; unfocused keeps focus', () => {
    let s = tabsReducer(three(), { type: 'split', dir: 'row', newId: 'b' })
    s = tabsReducer(s, { type: 'split', dir: 'column', newId: 'c' })
    // tree: t2p | (b / c), focused c
    s = tabsReducer(s, { type: 'focus', paneId: 'b' })
    const keep = tabsReducer(s, { type: 'closePane', paneId: 'c' })
    expect(keep.tabs[1].focused).toBe('b')
    const moved = tabsReducer(s, { type: 'closePane', paneId: 'b' })
    expect(moved.tabs[1].focused).toBe('c')
  })
  it('does not mutate input', () => {
    const s = three()
    const snap = JSON.stringify(s)
    tabsReducer(s, { type: 'split', dir: 'row', newId: 'n' })
    tabsReducer(s, { type: 'close', id: 't2' })
    tabsReducer(s, { type: 'rename', id: 't1', title: 'z' })
    expect(JSON.stringify(s)).toBe(snap)
  })
})

describe('pane zoom', () => {
  const twoPanes = (): TabsState => tabsReducer(three(), { type: 'split', dir: 'row', newId: 'n' })
  it('toggleZoom zooms the focused pane and toggles back', () => {
    let s = tabsReducer(twoPanes(), { type: 'toggleZoom' })
    expect(s.tabs[1].zoomed).toBe('n')
    s = tabsReducer(s, { type: 'toggleZoom' })
    expect(s.tabs[1].zoomed).toBeNull()
  })
  it('toggleZoom on a single-pane tab is a no-op', () => {
    const s = three()
    expect(tabsReducer(s, { type: 'toggleZoom' })).toBe(s)
  })
  it('split ends zoom', () => {
    let s = tabsReducer(twoPanes(), { type: 'toggleZoom' })
    s = tabsReducer(s, { type: 'split', dir: 'column', newId: 'm' })
    expect(s.tabs[1].zoomed).toBeNull()
    expect(s.tabs[1].focused).toBe('m')
  })
  it('closePane ends zoom and loses no other pane', () => {
    let s = tabsReducer(twoPanes(), { type: 'split', dir: 'column', newId: 'm' })
    s = tabsReducer(s, { type: 'toggleZoom' })
    s = tabsReducer(s, { type: 'closePane', paneId: 'm' })
    expect(s.tabs[1].zoomed).toBeNull()
    expect(s.tabs[1].root).toMatchObject({ kind: 'split' })
  })
  it('focusDir to another pane ends zoom; no neighbour keeps it', () => {
    let s = tabsReducer(twoPanes(), { type: 'toggleZoom' })
    const stay = tabsReducer(s, { type: 'focusDir', side: 'right' })
    expect(stay.tabs[1].zoomed).toBe('n')
    s = tabsReducer(s, { type: 'focusDir', side: 'left' })
    expect(s.tabs[1].focused).toBe('t2p')
    expect(s.tabs[1].zoomed).toBeNull()
  })
  it('focus of a different pane ends zoom; same pane keeps it', () => {
    const z = tabsReducer(twoPanes(), { type: 'toggleZoom' })
    expect(tabsReducer(z, { type: 'focus', paneId: 'n' }).tabs[1].zoomed).toBe('n')
    expect(tabsReducer(z, { type: 'focus', paneId: 't2p' }).tabs[1].zoomed).toBeNull()
  })
})

describe('user rename', () => {
  it('user title is not overwritten by auto titles; status still applies', () => {
    let s = tabsReducer(three(), { type: 'rename', id: 't1', title: 'mine', by: 'user' })
    expect(s.tabs[0]).toMatchObject({ title: 'mine', userTitle: true })
    s = tabsReducer(s, { type: 'rename', id: 't1', title: 'pwsh' })
    expect(s.tabs[0].title).toBe('mine')
    s = tabsReducer(s, { type: 'rename', id: 't1', title: 'mine (disconnected)', by: 'status' })
    expect(s.tabs[0].title).toBe('mine (disconnected)')
  })
})
