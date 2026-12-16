import { tabIcon, DISCONNECTED } from '../../src/renderer/src/layout/tabIcon'
import type { Tab } from '../../src/renderer/src/layout/tabs'

const tab = (title: string): Tab => ({
  id: 't',
  title,
  root: { kind: 'leaf', id: 'p' },
  focused: 'p',
  zoomed: null,
  userTitle: false
})

test('local pane shows the terminal glyph', () => {
  expect(tabIcon(tab('PowerShell'), new Map([['p', { kind: 'local' }]]))).toBe('local')
})

test('ssh pane shows the server glyph', () => {
  const specs = new Map([['p', { kind: 'ssh' as const, spec: { hostId: 'h' } }]])
  expect(tabIcon(tab('srv'), specs)).toBe('ssh')
})

test('disconnected title wins over the pane kind', () => {
  const specs = new Map([['p', { kind: 'ssh' as const, spec: { target: 'a@b' } }]])
  expect(tabIcon(tab('srv' + DISCONNECTED), specs)).toBe('disconnected')
})

test('unknown pane falls back to local', () => {
  expect(tabIcon(tab('x'), new Map())).toBe('local')
})
