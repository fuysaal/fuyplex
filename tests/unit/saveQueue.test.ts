import { describe, expect, it } from 'vitest'
import { createSaveQueue } from '../../src/renderer/src/keys/saveQueue'
import { bindChord, chordsOf, unbindChord } from '../../src/renderer/src/keys/conflicts'
import { defaultBindings, mergeBindings, type Action } from '../../src/shared/actions'

function setup(failOn: number[] = []): ReturnType<typeof build> {
  return build(failOn)
}

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
function build(failOn: number[]) {
  const diffs: Record<string, unknown>[] = []
  const views: Record<string, Action>[] = []
  const idle: Record<string, Action>[] = []
  let errors = 0
  let n = 0
  const q = createSaveQueue({
    initial: defaultBindings(),
    save: async (diff) => {
      await Promise.resolve()
      diffs.push(diff)
      if (failOn.includes(n++)) throw new Error('boom')
      return mergeBindings(diff)
    },
    onView: (b) => views.push(b),
    onIdle: (b) => idle.push(b),
    onError: () => errors++
  })
  return { q, diffs, views, idle, errors: () => errors }
}

const settled = (): Promise<void> => new Promise((r) => setTimeout(r, 20))

describe('createSaveQueue', () => {
  it('three rapid edits all end up in the final diff', async () => {
    const { q, diffs, idle } = setup()
    q.apply((b) => bindChord(b, 'tab.new', 'ctrl+shift+q'))
    q.apply((b) => bindChord(b, 'pane.splitRight', 'ctrl+d'))
    q.apply((b) => unbindChord(b, 'ctrl+w'))
    await settled()
    expect(diffs).toHaveLength(3)
    expect(diffs[2]).toEqual({
      'ctrl+shift+q': 'tab.new',
      'ctrl+d': 'pane.splitRight',
      'ctrl+w': null
    })
    expect(idle).toHaveLength(1)
    expect(chordsOf(idle[0], 'tab.new')).toContain('ctrl+shift+q')
    expect(q.view()).toEqual(idle[0])
  })
  it('a failing middle save rolls back to the last confirmed map; later edits still apply', async () => {
    const { q, diffs, idle, errors } = setup([1])
    q.apply((b) => bindChord(b, 'tab.new', 'ctrl+shift+q'))
    q.apply((b) => bindChord(b, 'pane.splitRight', 'ctrl+d'))
    q.apply((b) => unbindChord(b, 'ctrl+w'))
    await settled()
    expect(errors()).toBe(1)
    expect(diffs[2]).toEqual({ 'ctrl+shift+q': 'tab.new', 'ctrl+w': null })
    const final = idle[idle.length - 1]
    expect(final['ctrl+d']).toBeUndefined()
    expect(final['ctrl+shift+q']).toBe('tab.new')
    expect(final['ctrl+w']).toBeUndefined()
    expect(q.view()).toEqual(final)
  })
  it('sync only takes effect while idle', async () => {
    const { q } = setup()
    q.apply((b) => bindChord(b, 'tab.new', 'ctrl+shift+q'))
    q.sync(defaultBindings())
    expect(q.view()['ctrl+shift+q']).toBe('tab.new')
    await settled()
    q.sync(defaultBindings())
    expect(q.view()['ctrl+shift+q']).toBeUndefined()
  })
})
