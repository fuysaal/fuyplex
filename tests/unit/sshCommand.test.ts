import { describe, expect, it } from 'vitest'
import { HomePrompt, osc7Host, savedHostOf, typedAfter } from '../../src/renderer/src/sshCommand'

const hosts = [
  { id: '1', name: 'acme' },
  { id: '2', name: 'Işık Ltd' },
  { id: '3', name: 'twin' },
  { id: '4', name: 'twin' },
  { id: '5', name: 'Web' },
  { id: '6', name: 'web' }
]
const id = (c: string): string | undefined => savedHostOf(c, hosts)?.id

describe('savedHostOf', () => {
  it('takes the whole name, in any case, quoted or not', () => {
    expect(id('ssh acme')).toBe('1')
    expect(id('  ssh   ACME ')).toBe('1')
    expect(id('ssh.exe acme')).toBe('1')
    expect(id('ssh Işık Ltd')).toBe('2')
    expect(id('ssh "ışık ltd"')).toBe('2')
    expect(id('ssh web')).toBe('6')
  })
  it('leaves everything else to the real ssh', () => {
    for (const c of [
      'ssh',
      'ssh acm',
      'ssh acme uptime',
      'ssh root@acme',
      'ssh -v acme',
      'ssh acme; ls',
      'echo ssh acme',
      'ssh twin',
      'ssh WEB'
    ])
      expect(id(c), c).toBeUndefined()
  })
})

describe('typedAfter', () => {
  const type = (...keys: string[]): string | null => keys.reduce(typedAfter, '' as string | null)
  it('follows letters and backspace, and gives up on other keys', () => {
    expect(type('s', 's', 'x', '\x7f', 'h', ' ', 'ş')).toBe('ssh ş')
    expect(type('s', '\t')).toBeNull()
    expect(type('\x1b[A', 'a')).toBeNull()
  })
})

describe('HomePrompt', () => {
  it('waits for the prompts of lines sent before the first one', () => {
    const p = new HomePrompt()
    p.ran('cd x\rssh db\r')
    p.folder('windows')
    p.folder('windows')
    expect(p.at).toBe(false) // ssh runs now
    p.folder('windows')
    expect(p.at).toBe(true)
  })
  it('never takes a server for home when the own shell reports nothing', () => {
    const p = new HomePrompt()
    p.ran('\r')
    for (let i = 0; i < 3; i++) p.folder('server')
    expect(p.at).toBe(false)
  })
  it('is home only at a prompt of the shell that reported first', () => {
    const p = new HomePrompt()
    expect(p.at).toBe(false)
    p.folder(osc7Host('file://PC/home/me'))
    expect(p.at).toBe(true)
    p.leave()
    expect(p.at).toBe(false)
    p.folder(osc7Host('file://server/root'))
    expect(p.at).toBe(false)
    p.folder(osc7Host('file://pc/home/me'))
    expect(p.at).toBe(true)
  })
  it('goes on in another window where it was', () => {
    const a = new HomePrompt()
    a.folder('pc')
    a.ran('ssh server\r')
    const b = new HomePrompt()
    b.restore(a.save())
    b.folder('server')
    expect(b.at).toBe(false)
    b.folder('pc')
    expect(b.at).toBe(true)
  })
})
