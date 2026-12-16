import { serverAddress, toVaultItem } from '../../src/shared/vaultItems'
import { describe, expect, test, vi } from 'vitest'
import {
  UNLOCK_TTL_MS,
  PasswordManagers,
  VaultError,
  type RunResult,
  type VaultDeps
} from '../../src/main/pwmanager'
import { isVaultRef, vaultSummary } from '../../src/shared/vault'

type Call = { args: string[]; env?: Record<string, string>; input?: string }

function deps(
  answer: (args: string[], c: Call) => Partial<RunResult>,
  asks: Array<string | null> = []
): VaultDeps & { calls: Call[]; asked: number; clock: { t: number } } {
  const calls: Call[] = []
  const clock = { t: 1000 }
  const d = {
    calls,
    asked: 0,
    clock,
    find: () => ({ file: 'tool.exe', prefix: [] }),
    run: vi.fn(
      async (_cmd, args: string[], o: { env?: Record<string, string>; input?: string }) => {
        const c = { args, env: o.env, input: o.input }
        calls.push(c)
        return { code: 0, stdout: '', stderr: '', timedOut: false, ...answer(args, c) }
      }
    ),
    ask: vi.fn(async () => {
      d.asked++
      return asks.length ? (asks.shift() as string | null) : null
    }),
    now: () => clock.t
  }
  return d as unknown as VaultDeps & { calls: Call[]; asked: number; clock: { t: number } }
}

const code = async (p: Promise<unknown>): Promise<string> =>
  p.then(
    () => 'ok',
    (e: unknown) => (e instanceof VaultError ? e.code : String(e))
  )

describe('references', () => {
  test('well-formed ones pass; option-like, multi-line or partial ones are refused', () => {
    expect(isVaultRef({ kind: 'onepassword', ref: 'op://Private/web/password' })).toBe(true)
    expect(isVaultRef({ kind: 'onepassword', ref: 'Private/web/password' })).toBe(false)
    expect(isVaultRef({ kind: 'bitwarden', item: 'web-01' })).toBe(true)
    expect(isVaultRef({ kind: 'bitwarden', item: '--session=x' })).toBe(false)
    expect(isVaultRef({ kind: 'bitwarden', item: 'a\nb' })).toBe(false)
    expect(
      isVaultRef({ kind: 'keepassxc', database: 'C:\\k.kdbx', entry: 'Servers/web', keyFile: null })
    ).toBe(true)
    expect(
      isVaultRef({ kind: 'keepassxc', database: 'C:\\k.kdbx', entry: '', keyFile: null })
    ).toBe(false)
    expect(
      isVaultRef({ kind: 'keepassxc', database: '--no-password', entry: 'web', keyFile: null })
    ).toBe(false)
    expect(
      isVaultRef({ kind: 'keepassxc', database: 'C:\\k.kdbx', entry: 'web', keyFile: '-x' })
    ).toBe(false)
    expect(isVaultRef({ kind: 'lastpass', item: 'x' })).toBe(false)
    expect(vaultSummary({ kind: 'bitwarden', item: 'web-01' })).toBe('Bitwarden: web-01')
  })
})

describe('1Password', () => {
  test('op read returns the secret as is', async () => {
    const d = deps(() => ({ stdout: 's3cret ' }))
    expect(
      await new PasswordManagers(d).fetch({ kind: 'onepassword', ref: 'op://P/web/password' })
    ).toBe('s3cret ')
    expect(d.calls[0].args).toEqual(['read', '--no-newline', 'op://P/web/password'])
  })

  test('errors become clear codes', async () => {
    const v = (stderr: string): Promise<string> =>
      code(
        new PasswordManagers(deps(() => ({ code: 1, stderr }))).fetch({
          kind: 'onepassword',
          ref: 'op://P/w/p'
        })
      )
    expect(await v('[ERROR] authorization prompt dismissed')).toBe('CANCELLED')
    expect(await v('[ERROR] You are not signed in')).toBe('NOT_SIGNED_IN')
    expect(await v('[ERROR] "w" isn\'t an item in the "P" vault')).toBe('NOT_FOUND')
  })
})

describe('Bitwarden', () => {
  const bw = (status: string, getOk = true): ReturnType<typeof deps> =>
    deps(
      (args): Partial<RunResult> => {
        if (args[0] === 'status') return { stdout: JSON.stringify({ status }) }
        if (args[0] === 'unlock') return { stdout: 'SESSIONKEY\n' }
        return getOk ? { stdout: 'pw\n' } : { code: 1, stderr: 'Not found.' }
      },
      ['master']
    )

  test('asks the master password once, passes it and the session only through env', async () => {
    const d = bw('locked')
    const v = new PasswordManagers(d)
    expect(await v.fetch({ kind: 'bitwarden', item: 'web' })).toBe('pw')
    const unlock = d.calls.find((c) => c.args[0] === 'unlock')!
    expect(unlock.args).not.toContain('master')
    expect(unlock.env).toEqual({ FUYPLEX_BW_PASSWORD: 'master' })
    const get = d.calls.find((c) => c.args[0] === 'get')!
    expect(get.args).toEqual(['get', 'password', 'web', '--nointeraction'])
    expect(get.env).toEqual({ BW_SESSION: 'SESSIONKEY' })
    // Second fetch: no prompt, no status call.
    await v.fetch({ kind: 'bitwarden', item: 'web' })
    expect(d.asked).toBe(1)
    // After the unlock time, it asks again; forget() drops it at once.
    d.clock.t += UNLOCK_TTL_MS + 1
    expect(await code(v.fetch({ kind: 'bitwarden', item: 'web' }))).toBe('CANCELLED')
  })

  test('two connects at once ask for the master password once', async () => {
    const d = bw('locked')
    const v = new PasswordManagers(d)
    const both = await Promise.all([
      v.fetch({ kind: 'bitwarden', item: 'a' }),
      v.fetch({ kind: 'bitwarden', item: 'b' })
    ])
    expect(both).toEqual(['pw', 'pw'])
    expect(d.asked).toBe(1)
  })

  test('not signed in, cancelled and not found', async () => {
    expect(
      await code(
        new PasswordManagers(bw('unauthenticated')).fetch({ kind: 'bitwarden', item: 'w' })
      )
    ).toBe('NOT_SIGNED_IN')
    const cancelled = deps(
      (a) => (a[0] === 'status' ? { stdout: '{"status":"locked"}' } : {}),
      [null]
    )
    expect(
      await code(new PasswordManagers(cancelled).fetch({ kind: 'bitwarden', item: 'w' }))
    ).toBe('CANCELLED')
    expect(
      await code(new PasswordManagers(bw('locked', false)).fetch({ kind: 'bitwarden', item: 'w' }))
    ).toBe('NOT_FOUND')
  })
})

describe('KeePassXC', () => {
  const ref = {
    kind: 'keepassxc' as const,
    database: 'C:\\k.kdbx',
    entry: 'Servers/web',
    keyFile: null
  }

  test('two fetches from one database at once ask its password once', async () => {
    const d = deps(() => ({ stdout: 'pw\n' }), ['dbpass'])
    const v = new PasswordManagers(d)
    expect(await Promise.all([v.fetch(ref), v.fetch({ ...ref, entry: 'Servers/db' })])).toEqual([
      'pw',
      'pw'
    ])
    expect(d.asked).toBe(1)
  })

  test('database password goes to stdin; remembered until forget()', async () => {
    const d = deps(() => ({ stdout: 'pw\r\n' }), ['dbpass'])
    const v = new PasswordManagers(d)
    expect(await v.fetch(ref)).toBe('pw')
    expect(d.calls[0].args).toEqual([
      'show',
      '-q',
      '-s',
      '-a',
      'Password',
      'C:\\k.kdbx',
      'Servers/web'
    ])
    expect(d.calls[0].input).toBe('dbpass\n')
    await v.fetch(ref)
    expect(d.asked).toBe(1)
    v.forget()
    expect(await code(v.fetch(ref))).toBe('CANCELLED')
  })

  test('a wrong password asks again; a missing entry says so', async () => {
    let n = 0
    const d = deps(
      () =>
        n++ === 0
          ? { code: 1, stderr: 'Error while reading the database: Invalid credentials' }
          : { stdout: 'pw' },
      ['bad', 'good']
    )
    expect(await new PasswordManagers(d).fetch(ref)).toBe('pw')
    expect(d.asked).toBe(2)
    const missing = deps(
      () => ({ code: 1, stderr: 'Could not find entry with path Servers/web.' }),
      ['x']
    )
    expect(await code(new PasswordManagers(missing).fetch(ref))).toBe('NOT_FOUND')
  })

  test('a key file is passed with -k', async () => {
    const d = deps(() => ({ stdout: 'pw' }), ['p'])
    await new PasswordManagers(d).fetch({ ...ref, keyFile: 'C:\\k.key' })
    expect(d.calls[0].args).toContain('-k')
  })
})

test('a missing tool says how to get it', async () => {
  const d = deps(() => ({}))
  d.find = () => null
  await expect(
    new PasswordManagers(d).fetch({
      kind: 'keepassxc',
      ...{ database: 'a', entry: 'b', keyFile: null }
    })
  ).rejects.toThrow(/winget install KeePassXCTeam/)
})

describe('entries as hosts to add', () => {
  const csv =
    '"Group","Title","Username","Password","URL","Notes","TOTP","Icon"\r\n' +
    '"Passwords","Ubuntuwazuh","ubuntuwazuh","s3cret,""x""","192.168.127.140:22","a\nb","","0"\r\n' +
    '"Passwords/Lab","dc","admin","s3cret","rdp://dc-01","","","0"\r\n' +
    '"Passwords/Lab","boş","u","s3cret","","","","0"\r\n' +
    '"Passwords","mail","me","s3cret","https://mail.example.com","","","0"\r\n' +
    '"Passwords","twin","a","s3cret","h1","","","0"\r\n' +
    '"Passwords","twin","b","s3cret","h2","","","0"\r\n' +
    '"Passwords/Recycle Bin","old","u","s3cret","h3","","","0"\r\n'

  test('KeePassXC: title, user and URL, folder as group; no password in the result', async () => {
    const d = deps((args) => ({ stdout: args[0] === 'export' ? csv : 'pw\r\n' }), ['dbpass'])
    const v = new PasswordManagers(d)
    const items = await v.items({ kind: 'keepassxc', database: 'C:\\k.kdbx', keyFile: null })
    expect(JSON.stringify(items)).not.toContain('s3cret')
    expect(items[0]).toEqual({
      ref: { kind: 'keepassxc', database: 'C:\\k.kdbx', entry: 'Ubuntuwazuh', keyFile: null },
      title: 'Ubuntuwazuh',
      group: null,
      username: 'ubuntuwazuh',
      protocol: 'ssh',
      host: '192.168.127.140',
      port: 22,
      problem: null
    })
    expect(items[1]).toMatchObject({ group: 'Lab', protocol: 'rdp', host: 'dc-01', port: 3389 })
    expect(items[1].ref).toMatchObject({ entry: 'Lab/dc' })
    expect(items.map((i) => i.problem)).toEqual([
      null,
      null,
      'address',
      'website',
      null,
      'duplicate'
    ])
    expect(d.calls[0].args).toEqual(['export', '-q', '-f', 'csv', 'C:\\k.kdbx'])
    // The unlock serves the password fetch that follows.
    expect(await v.fetch(items[0].ref)).toBe('pw')
    expect(d.ask).toHaveBeenCalledTimes(1)
  })

  test('Bitwarden: logins by id, the first URI that is a server; no password in the result', async () => {
    const list = JSON.stringify([
      {
        id: 'id-1',
        type: 1,
        name: 'web',
        login: {
          username: 'ops',
          password: 's3cret',
          uris: [{ uri: 'https://panel.example.com' }, { uri: 'ssh://web.lan:2222' }]
        }
      },
      { id: 'id-2', type: 2, name: 'note' },
      { id: 'id-3', type: 1, name: 'bare', login: { uris: null } }
    ])
    const answers: Record<string, string> = {
      status: '{"status":"locked"}',
      unlock: 'KEY',
      list
    }
    const d = deps((args) => ({ stdout: answers[args[0]] ?? '' }), ['master'])
    const items = await new PasswordManagers(d).items({ kind: 'bitwarden' })
    expect(JSON.stringify(items)).not.toContain('s3cret')
    expect(items).toHaveLength(2)
    expect(items[0]).toMatchObject({
      ref: { kind: 'bitwarden', item: 'id-1' },
      title: 'web',
      username: 'ops',
      host: 'web.lan',
      port: 2222,
      problem: null
    })
    const call = d.calls.find((c) => c.args[0] === 'list')!
    expect(call.args).toEqual(['list', 'items', '--nointeraction'])
    expect(call.env).toEqual({ BW_SESSION: 'KEY' })
  })

  test('1Password: login items with a reference by ids', async () => {
    const d = deps(() => ({
      stdout: JSON.stringify([
        {
          id: 'abc',
          title: 'web',
          vault: { id: 'v1', name: 'Private' },
          additional_information: 'ops',
          urls: [{ primary: true, href: '10.0.0.5:22' }]
        }
      ])
    }))
    expect(await new PasswordManagers(d).items({ kind: 'onepassword' })).toEqual([
      expect.objectContaining({
        ref: { kind: 'onepassword', ref: 'op://v1/abc/password' },
        username: 'ops',
        host: '10.0.0.5',
        port: 22
      })
    ])
  })

  test('an answer that is not JSON is an error without its text', async () => {
    const d = deps(() => ({ stdout: 'oops s3cret' }))
    await expect(new PasswordManagers(d).items({ kind: 'onepassword' })).rejects.toThrow(
      '1Password: unexpected answer.'
    )
  })

  test('addresses', () => {
    const ssh = (host: string, port = 22, username = ''): unknown => ({
      protocol: 'ssh',
      host,
      port,
      username
    })
    expect(serverAddress('10.0.0.5')).toEqual(ssh('10.0.0.5'))
    expect(serverAddress(' 10.0.0.5 2222 ')).toEqual(ssh('10.0.0.5', 2222))
    expect(serverAddress('ssh://ops:pw@web:2200/')).toEqual(ssh('web', 2200, 'ops'))
    expect(serverAddress('https://10.0.0.5:22')).toEqual(ssh('10.0.0.5'))
    expect(serverAddress('[fe80::1]:22')).toEqual(ssh('fe80::1'))
    expect(serverAddress('fe80::1')).toEqual(ssh('fe80::1'))
    expect(serverAddress('dc:3389')).toMatchObject({ protocol: 'rdp', port: 3389 })
    expect(serverAddress('https://example.com')).toBe('website')
    expect(serverAddress('example.com/login')).toBe('website')
    for (const bad of ['', '-oProxyCommand=x', 'a b c', 'h:99999', 'h:0'])
      expect(serverAddress(bad), bad).toBeNull()
  })

  test('a user name no host can have is flagged before adding', () => {
    const ref = { kind: 'bitwarden', item: 'x' } as const
    for (const username of ['-x', 'a\nb', ''])
      expect(toVaultItem(ref, { title: 't', username, urls: ['h'] }).problem).toBe('username')
  })

  test('a missing database or key file is named before any password is asked', async () => {
    const d = { ...deps(() => ({})), exists: (f: string) => f === 'C:\\k.kdbx' }
    const v = new PasswordManagers(d)
    await expect(
      v.items({ kind: 'keepassxc', database: 'C:\\typo.kdbx', keyFile: null })
    ).rejects.toThrow(/typo\.kdbx was not found/)
    await expect(
      v.items({ kind: 'keepassxc', database: 'C:\\k.kdbx', keyFile: 'C:\\key' })
    ).rejects.toThrow(/key was not found/)
    expect(d.ask).not.toHaveBeenCalled()
  })
})
