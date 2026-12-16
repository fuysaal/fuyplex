import { describe, it, expect } from 'vitest'
import {
  OPENSSH_AGENT_PIPE,
  PageantAgent,
  agentLabel,
  pagentPath,
  resolveAgent
} from '../../src/main/sessions/agents'

const env = (have: string[]): { exists: (p: string) => boolean; pagent: string } => ({
  exists: (p) => have.includes(p),
  pagent: 'C:\\app\\pagent.exe'
})

describe.runIf(process.platform === 'win32')('SSH agent choice (Windows)', () => {
  it('auto: the OpenSSH agent when it runs, else Pageant', () => {
    expect(resolveAgent('auto', env([OPENSSH_AGENT_PIPE, 'C:\\app\\pagent.exe']))).toBe(
      OPENSSH_AGENT_PIPE
    )
    const p = resolveAgent('auto', env(['C:\\app\\pagent.exe']))
    expect(p).toBeInstanceOf(PageantAgent)
    expect(agentLabel(p)).toBe('Pageant')
  })

  it('a chosen agent is used even when the other one runs, and none when it is missing', () => {
    expect(
      resolveAgent('pageant', env([OPENSSH_AGENT_PIPE, 'C:\\app\\pagent.exe']))
    ).toBeInstanceOf(PageantAgent)
    expect(resolveAgent('openssh', env(['C:\\app\\pagent.exe']))).toBeNull()
    expect(agentLabel(null)).toBe('no SSH agent')
  })

  it('the Pageant helper ships with ssh2 and is unpacked from the archive in the app', () => {
    expect(pagentPath()).toMatch(/ssh2[\\/]util[\\/]pagent\.exe$/)
  })

  it('a helper that fails ends the request with an error', async () => {
    // Any program that is not the helper fails the request.
    const agent = new PageantAgent(process.execPath)
    const err = await new Promise<Error | undefined>((resolve) =>
      agent.getIdentities((e) => resolve(e ?? undefined))
    )
    expect(err).toBeInstanceOf(Error)
  })
})
