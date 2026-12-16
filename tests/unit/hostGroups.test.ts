import { groupHosts } from '../../src/renderer/src/components/hostGroups'
import type { Host } from '../../src/shared/types'

const host = (id: string, group: string | null): Host =>
  ({ id, protocol: 'ssh', name: id, host: 'h', port: 22, username: 'u', group }) as Host

test('named groups sort with English collation, ungrouped last', () => {
  const groups = groupHosts([
    host('a', null),
    host('b', 'ırmak'),
    host('c', 'izmir'),
    host('d', 'Istanbul')
  ]).map(([g]) => g)
  expect(groups).toEqual(['Istanbul', 'izmir', 'ırmak', null])
})

test('hosts keep their order inside a group', () => {
  const [[, items]] = groupHosts([host('x', 'g'), host('y', 'g')])
  expect(items.map((h) => h.id)).toEqual(['x', 'y'])
})

test('saved empty groups are listed; host groups missing from the list still show', () => {
  const out = groupHosts([host('a', 'Prod'), host('b', 'Stray')], ['Prod', 'Empty'])
  expect(out.map(([g, items]) => [g, items.length])).toEqual([
    ['Empty', 0],
    ['Prod', 1],
    ['Stray', 1]
  ])
})
