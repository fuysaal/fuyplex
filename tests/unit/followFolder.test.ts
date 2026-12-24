import { describe, expect, it } from 'vitest'
import { followFolder } from '../../src/renderer/src/components/sftp/followFolder'

/** A terminal and a panel, both in /home; lists are answered by hand. */
function setup(): {
  s: { terminal: string; panel: string }
  lists: Array<{ path: string; answer: (e: string[] | null) => void }>
  start: () => ReturnType<typeof followFolder>
} {
  const s = { terminal: '/home', panel: '/home' }
  const seen = { current: '/home' as string | null }
  const lists: Array<{ path: string; answer: (e: string[] | null) => void }> = []
  const start = (): ReturnType<typeof followFolder> =>
    followFolder<string[]>({
      ask: () => s.terminal,
      list: (path) => new Promise((answer) => lists.push({ path, answer })),
      here: () => s.panel,
      show: (path) => {
        s.panel = path
      },
      seen
    })
  return { s, lists, start }
}
const settle = (): Promise<void> => new Promise((r) => setTimeout(r))

describe('followFolder', () => {
  it('goes to the folder even when asked again while that is being read', async () => {
    const { s, lists, start } = setup()
    const f = start()
    s.terminal = '/srv'
    void f.go()
    await settle()
    void f.go()
    await settle()
    lists.forEach((l) => l.answer([]))
    await settle()
    expect(s.panel).toBe('/srv')
  })

  it('goes there after a restart that cut the reading off', async () => {
    const { s, lists, start } = setup()
    const f = start()
    s.terminal = '/srv'
    void f.go()
    await settle()
    f.stop()
    const next = start()
    void next.go()
    await settle()
    lists.forEach((l) => l.answer([]))
    await settle()
    expect(s.panel).toBe('/srv')
  })

  it('shows only the newest of two folders', async () => {
    const { s, lists, start } = setup()
    const f = start()
    s.terminal = '/srv'
    void f.go()
    await settle()
    s.terminal = '/var'
    void f.go()
    await settle()
    lists[1].answer([])
    lists[0].answer([])
    await settle()
    expect(s.panel).toBe('/var')
  })

  it('stays when the folder cannot be read or the user went elsewhere', async () => {
    const { s, lists, start } = setup()
    const f = start()
    s.terminal = '/root'
    void f.go()
    await settle()
    lists[0].answer(null)
    await settle()
    expect(s.panel).toBe('/home')
    s.terminal = '/srv'
    void f.go()
    await settle()
    s.panel = '/etc'
    void f.go()
    lists[1].answer([])
    await settle()
    expect(s.panel).toBe('/etc')
    await f.go()
    expect(lists).toHaveLength(2)
  })
})
