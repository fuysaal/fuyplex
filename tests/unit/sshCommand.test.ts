import { describe, expect, it } from 'vitest'
import { HomePrompt, savedHostOf, typedAfter } from '../../src/renderer/src/sshCommand'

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
    // Ctrl+Backspace: a letter in some shells, a word in others.
    expect(type('s', 's', 'h', '\b')).toBeNull()
  })
})

describe('HomePrompt', () => {
  const own = 'P;fuyplex=aa11'
  const started = (): HomePrompt => {
    const p = new HomePrompt()
    p.start('aa11')
    return p
  }
  it('waits for the prompts of lines sent before the first one', () => {
    const p = started()
    p.ran('cd x\rssh db\r')
    p.mark(own)
    p.mark(own)
    expect(p.at).toBe(false) // ssh runs now
    p.mark(own)
    expect(p.at).toBe(true)
  })
  it('is home only when the shell shows the key of this terminal', () => {
    const p = started()
    expect(p.at).toBe(false)
    expect(p.mark(own)).toBe(true)
    expect(p.at).toBe(true)
    p.ran('ssh server\r')
    for (const forged of ['P;fuyplex=', 'P;fuyplex=bb22', 'P;fuyplex=aa11x', 'P', 'A', 'D;0', ''])
      expect(p.mark(forged), forged).toBe(false)
    expect(p.at).toBe(false)
    p.mark(own)
    expect(p.at).toBe(true)
  })
  it('never is home in a shell without a key', () => {
    const p = new HomePrompt()
    for (const key of [undefined, '']) {
      p.start(key)
      expect(p.mark('P;fuyplex=')).toBe(false)
      expect(p.mark('P;fuyplex=undefined')).toBe(false)
      expect(p.mark('P;fuyplex=null')).toBe(false)
      expect(p.at).toBe(false)
    }
  })
  it('a new shell in the same terminal has a key of its own', () => {
    const p = started()
    p.mark(own)
    p.start('cc33')
    expect(p.at).toBe(false)
    expect(p.mark(own)).toBe(false)
    expect(p.mark('P;fuyplex=cc33')).toBe(true)
  })
  it('is not sure of a prompt while lines sent during a command may still wait', () => {
    const p = started()
    p.mark(own)
    expect(p.sure).toBe(true)
    p.ran('sleep 5\r')
    p.ran('ssh server\r') // the shell reads it after the next prompt
    p.mark(own)
    expect([p.at, p.sure]).toEqual([true, false])
    p.ran('exit\r') // typed on the server: another line may start the next one
    p.mark(own)
    expect([p.at, p.sure]).toEqual([true, false])
    p.move() // that line ran: what shows now may be a server's
    p.echoed()
    expect(p.sure).toBe(false)
    p.mark(own)
    p.echoed() // the shell reads what is typed now, so nothing was left
    expect(p.sure).toBe(true)
    p.move() // a long line goes on below
    expect(p.sure).toBe(true)
    p.ran('ls\r')
    p.mark(own)
    expect(p.sure).toBe(true)
    p.ran('sleep 5\rssh server\r')
    p.mark(own)
    expect([p.at, p.sure]).toEqual([true, false])
  })
  it('is not sure of the prompt cmd shows before a command of a script', () => {
    const p = started()
    p.mark(`${own};echo`)
    expect(p.sure).toBe(true)
    p.move()
    expect([p.at, p.sure]).toEqual([true, false])
    p.mark(own) // other shells: a prompt of two lines
    p.move()
    expect(p.sure).toBe(true)
  })
  it('Ctrl+O runs the line too', () => {
    const p = started()
    p.mark(own)
    p.ran('\x0f')
    expect([p.at, p.sure]).toEqual([false, false])
  })
  it('goes on in another window where it was', () => {
    const a = started()
    a.mark(own)
    a.ran('ssh server\r')
    const b = new HomePrompt()
    b.restore(a.save())
    expect(b.mark('P;fuyplex=bb22')).toBe(false)
    expect(b.at).toBe(false)
    b.mark(own)
    expect(b.at).toBe(true)
  })
})
