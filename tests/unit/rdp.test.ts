import { EventEmitter } from 'node:events'
import { execFileSync } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import { expect, test } from 'vitest'
import {
  addCredential,
  cleanupRdpCredentials,
  isValidRdpTarget,
  openRdp,
  rdpAddress,
  rdpFile,
  type RdpDeps
} from '../../src/main/sessions/rdp'
import { systemTool } from '../../src/main/programPath'

const CMDKEY = systemTool('cmdkey.exe')

const NONE_LIST = 'Currently stored credentials for TERMSRV/desk:\r\n\r\n* NONE *\r\n'
const HAS_LIST =
  'Currently stored credentials for TERMSRV/desk:\r\n\r\n    Target: TERMSRV/desk\r\n    Type: Domain Password\r\n'

function fakeDeps(
  list: string,
  recorded: string[] = [],
  { noClient = false, spawnError = null as Error | null, credentialFails = false } = {}
): RdpDeps & {
  calls: string[][]
  files: Map<string, string>
  child: EventEmitter
  recorded: string[]
} {
  const calls: string[][] = []
  const files = new Map<string, string>()
  const child = new EventEmitter()
  return {
    calls,
    files,
    child,
    recorded,
    ledger: {
      list: () => [...recorded],
      add: (t) => {
        if (!recorded.includes(t)) recorded.push(t)
      },
      remove: (t) => {
        const i = recorded.indexOf(t)
        if (i >= 0) recorded.splice(i, 1)
      }
    },
    dir: path.join(os.tmpdir(), 'fuyplex-rdp-test'),
    run: async (cmd, args) => {
      calls.push([cmd, ...args])
      return { code: 0, stdout: args[0].startsWith('/list') ? list : '' }
    },
    addCredential: async (...a) => {
      calls.push(['add', ...a])
      return !credentialFails
    },
    client: () => (noClient ? null : 'mstsc.exe'),
    launch: (cmd, args) => {
      calls.push([cmd, ...args])
      queueMicrotask(() => (spawnError ? child.emit('error', spawnError) : child.emit('spawn')))
      return child as never
    },
    writeFile: (f, d) => files.set(f, d),
    removeFile: (f) => files.delete(f)
  }
}

const target = { host: 'desk', port: 3389, username: 'me', password: 'pw' }

test('the password is in no command line', async () => {
  const d = fakeDeps(NONE_LIST)
  await openRdp({ ...target, password: 'S3cret-pw' }, d)
  d.child.emit('exit', 0)
  await expect.poll(() => d.recorded).toEqual([])
  expect(d.calls.filter((c) => c[0] !== 'add' && c.join(' ').includes('S3cret-pw'))).toEqual([])
})

test('Windows does not take the credential: a clear error, and nothing stays behind', async () => {
  const d = fakeDeps(NONE_LIST, [], { credentialFails: true })
  await expect(openRdp(target, d)).rejects.toThrow('RDP_FAILED')
  expect(d.calls.some((c) => c[0] === 'mstsc.exe')).toBe(false)
  expect(d.calls.at(-1)).toEqual([CMDKEY, '/delete:TERMSRV/desk'])
  expect(d.recorded).toEqual([])
})

test('a password too long for cmdkey is not stored: mstsc asks', async () => {
  const d = fakeDeps(NONE_LIST)
  await openRdp({ ...target, password: 'a'.repeat(256) }, d)
  expect(d.calls.map((c) => c[0])).toEqual(['mstsc.exe'])
  await openRdp({ ...target, password: 'a'.repeat(255) }, d)
  expect(d.calls.some((c) => c[0] === 'add')).toBe(true)
})

test('a password with control characters is refused', () => {
  for (const c of ['\r', '\n', '\0', '\b', '\x1b', '\x7f'])
    expect(isValidRdpTarget({ ...target, password: `a${c}b` })).toBe(false)
  expect(isValidRdpTarget({ ...target, password: ' ö ş "%!^&|<> 😀 ' })).toBe(true)
})

test('address and .rdp file', () => {
  expect(rdpAddress('desk', 3389)).toBe('desk')
  expect(rdpAddress('desk', 3390)).toBe('desk:3390')
  expect(rdpAddress('fe80::1', 3389)).toBe('[fe80::1]')
  expect(rdpFile(target)).toContain('full address:s:desk\r\n')
  expect(rdpFile(target)).toContain('username:s:me\r\n')
  expect(rdpFile({ ...target, username: '' })).not.toContain('username:')
})

test('rejects values that could inject .rdp lines', () => {
  expect(isValidRdpTarget(target)).toBe(true)
  expect(isValidRdpTarget({ ...target, host: 'a\r\nb' })).toBe(false)
  expect(isValidRdpTarget({ ...target, username: 'x\ny' })).toBe(false)
  expect(isValidRdpTarget({ ...target, host: '' })).toBe(false)
})

test('a saved password becomes a temporary credential removed when mstsc exits', async () => {
  const d = fakeDeps(NONE_LIST)
  await openRdp(target, d)
  expect(d.calls).toContainEqual(['add', 'TERMSRV/desk', 'me', 'pw'])
  const launch = d.calls.find((c) => c[0] === 'mstsc.exe')!
  expect(d.files.get(launch[1])?.startsWith('﻿')).toBe(true)
  d.child.emit('exit', 0)
  expect(d.files.size).toBe(0)
  await expect.poll(() => d.calls.at(-1)).toEqual([CMDKEY, '/delete:TERMSRV/desk'])
})

test('a credential the user saved is never overwritten or deleted', async () => {
  const d = fakeDeps(HAS_LIST)
  await openRdp(target, d)
  d.child.emit('exit', 0)
  expect(d.calls.filter((c) => c[0] === CMDKEY).map((c) => c[1])).toEqual(['/list:TERMSRV/desk'])
})

test('without a saved password mstsc asks; no credential is touched', async () => {
  const d = fakeDeps(NONE_LIST)
  await openRdp({ ...target, password: null }, d)
  expect(d.calls.filter((c) => c[0] === CMDKEY)).toEqual([])
  expect(d.calls.some((c) => c[0] === 'mstsc.exe')).toBe(true)
})

test('the temporary credential is recorded until it is removed', async () => {
  const d = fakeDeps(NONE_LIST)
  await openRdp(target, d)
  expect(d.recorded).toEqual(['TERMSRV/desk'])
  d.child.emit('exit', 0)
  await expect.poll(() => d.recorded).toEqual([])
})

test("a credential left by a crash is Fuyplex's: refreshed with the current password and removed", async () => {
  const d = fakeDeps(HAS_LIST, ['TERMSRV/desk'])
  await openRdp(target, d)
  expect(d.calls).toContainEqual(['add', 'TERMSRV/desk', 'me', 'pw'])
  d.child.emit('exit', 0)
  await expect.poll(() => d.calls.at(-1)).toEqual([CMDKEY, '/delete:TERMSRV/desk'])
})

test('startup and quit remove every recorded credential', async () => {
  const d = fakeDeps(NONE_LIST, ['TERMSRV/a', 'TERMSRV/b'])
  await cleanupRdpCredentials(d)
  expect(d.calls).toEqual([
    [CMDKEY, '/delete:TERMSRV/a'],
    [CMDKEY, '/delete:TERMSRV/b']
  ])
  expect(d.recorded).toEqual([])
})

test('no Remote Desktop client: a clear error and no credential is added', async () => {
  const d = fakeDeps(NONE_LIST, [], { noClient: true })
  await expect(openRdp(target, d)).rejects.toThrow('RDP_NO_CLIENT')
  expect(d.calls).toEqual([])
  expect(d.recorded).toEqual([])
})

test('a client that cannot start is reported and the credential is removed', async () => {
  const d = fakeDeps(NONE_LIST, [], { spawnError: new Error('ENOENT') })
  await expect(openRdp(target, d)).rejects.toThrow('RDP_FAILED')
  expect(d.files.size).toBe(0)
  await expect.poll(() => d.calls.at(-1)).toEqual([CMDKEY, '/delete:TERMSRV/desk'])
  await expect.poll(() => d.recorded).toEqual([])
})

/** The password Windows holds for a credential, as base64 of its UTF-16 text. */
const READ_BACK = `Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class Cred {
  [StructLayout(LayoutKind.Sequential)] struct C { public int F, T; public IntPtr N, Co; public long W; public int S; public IntPtr B; }
  [DllImport("advapi32", CharSet = CharSet.Unicode)] static extern bool CredReadW(string n, int t, int f, out IntPtr p);
  public static string Get(string n) {
    IntPtr p; if (!CredReadW(n, 1, 0, out p)) return "none";
    var c = (C)Marshal.PtrToStructure(p, typeof(C)); var b = new byte[c.S];
    if (c.S > 0) Marshal.Copy(c.B, b, 0, c.S);
    return Convert.ToBase64String(b);
  }
}
'@
[Cred]::Get($env:FUYPLEX_TEST_CRED)`

test.runIf(process.platform === 'win32')(
  'the real cmdkey takes the password from its console',
  async () => {
    const name = 'TERMSRV/fuyplex-test-probe.invalid'
    const cmdkey = (arg: string): string => execFileSync(CMDKEY, [arg], { encoding: 'latin1' })
    const stored = (): string =>
      Buffer.from(
        execFileSync(systemTool('powershell.exe'), ['-NoProfile', '-Command', READ_BACK], {
          encoding: 'utf8',
          env: { ...process.env, FUYPLEX_TEST_CRED: name }
        }).trim(),
        'base64'
      ).toString('utf16le')
    try {
      for (const pw of [' p"%^&|öşİ😀 ', 'x'.repeat(255)]) {
        expect(await addCredential(name, 'probe', pw)).toBe(true)
        expect(stored()).toBe(pw)
      }
    } finally {
      cmdkey(`/delete:${name}`)
    }
  },
  30_000
)
