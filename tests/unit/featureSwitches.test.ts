import { describe, expect, it } from 'vitest'
import { ACTIONS } from '../../src/shared/actions'
import { actionOn, visibleActions } from '../../src/shared/featureSwitches'
import { DEFAULT_SETTINGS } from '../../src/shared/settingsDefaults'
import { buildRows } from '../../src/renderer/src/components/paletteRows'
import type { Host, Snippet } from '../../src/shared/types'

const s = DEFAULT_SETTINGS
const allOn = { ...s, aiEnabled: true, listenerEnabled: true }
const keys = (q: string, d: Parameters<typeof buildRows>[1]): string[] =>
  buildRows(q, d).map((r) => r.key)

describe('feature switches', () => {
  it('keeps what worked before on, the listener and the AI off', () => {
    expect(s).toMatchObject({
      containersEnabled: true,
      tunnelsEnabled: true,
      passwordManagersEnabled: true,
      sftpEnabled: true,
      snippetsEnabled: true,
      listenerEnabled: false,
      aiEnabled: false
    })
    expect(visibleActions(allOn)).toHaveLength(ACTIONS.length)
  })

  it.each([
    ['tunnelsEnabled', ['tunnels.open']],
    ['sftpEnabled', ['pane.openSftp']],
    ['globalSearchEnabled', ['term.findAll']],
    ['commandTimeline', ['timeline.open']],
    ['aiEnabled', ['ai.ask']],
    ['listenerEnabled', ['listener.open', 'term.upgradeShell']],
    ['projectModeEnabled', ['project.open', 'evidence.add', 'evidence.screenshot']]
  ] as const)('%s off takes its actions away', (key, ids) => {
    const off = { ...allOn, [key]: false }
    const hidden = ACTIONS.filter((a) => !actionOn(a.id, off)).map((a) => a.id)
    expect(hidden.sort()).toEqual([...ids].sort())
  })

  it('leaves the commands of a switched-off feature out of the palette', () => {
    const off = { ...allOn, tunnelsEnabled: false }
    expect(keys('>tunnels', { hosts: [], features: allOn })).toContain('action:tunnels.open')
    expect(keys('>tunnels', { hosts: [], features: off })).not.toContain('action:tunnels.open')
    expect(keys('tunnels', { hosts: [], features: off })).not.toContain('action:tunnels.open')
    expect(keys('/help', { hosts: [], features: off })).not.toContain('action:tunnels.open')
  })

  it('leaves the lists of a switched-off feature out of the palette', () => {
    const features = {
      ...allOn,
      containersEnabled: false,
      snippetsEnabled: false,
      workspacesEnabled: false
    }
    const docker = {
      installed: true,
      error: null,
      engine: 'docker' as const,
      items: [{ id: 'a'.repeat(12), name: 'web', image: 'nginx', status: 'Up' }]
    }
    const snippets = [{ id: 'x', name: 'web', command: 'ls' } as Snippet]
    const d = { hosts: [] as Host[], docker, snippets, features }
    expect(keys('/', d)).toEqual(['slash:help', 'slash:hosts', 'slash:settings'])
    expect(keys('web', d).filter((k) => /^(docker|snippet):/.test(k))).toEqual([])
    expect(keys('/docker ', d)).toEqual([])
    expect(keys('/snippets ', d)).toEqual([])
  })
})
