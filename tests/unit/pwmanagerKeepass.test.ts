// The real keepassxc-cli, when it is installed: a throw-away database, read back
// through Fuyplex's Vault. Skipped on machines without KeePassXC.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, expect, test } from 'vitest'
import { PasswordManagers, VaultError } from '../../src/main/pwmanager'
import { findTool, runTool } from '../../src/main/pwmanager/tools'

const tool = findTool('keepassxc')
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-kdbx-'))
const db = path.join(dir, 'test.kdbx')
const DB_PASS = 'db-pass-123'
const ENTRY_PASS = 'Entry p@ss with spaces'

afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))

test.skipIf(!tool)(
  'reads an entry of a real KeePassXC database',
  async () => {
    const t = tool!
    const made = await runTool(t, ['db-create', '-q', '-p', db], {
      input: `${DB_PASS}\n${DB_PASS}\n`,
      timeoutMs: 60_000
    })
    expect(made.code, made.stderr).toBe(0)
    const mk = await runTool(t, ['mkdir', '-q', db, 'Servers'], {
      input: `${DB_PASS}\n`,
      timeoutMs: 60_000
    })
    expect(mk.code, mk.stderr).toBe(0)
    const add = await runTool(t, ['add', '-q', '-u', 'root', '-p', db, 'Servers/web-01'], {
      input: `${DB_PASS}\n${ENTRY_PASS}\n`,
      timeoutMs: 60_000
    })
    expect(add.code, add.stderr).toBe(0)

    const asks: string[] = ['wrong', DB_PASS]
    const v = new PasswordManagers({
      find: () => t,
      run: runTool,
      ask: async () => asks.shift() ?? null,
      now: () => Date.now()
    })
    const ref = { kind: 'keepassxc' as const, database: db, entry: 'Servers/web-01', keyFile: null }
    expect(await v.fetch(ref)).toBe(ENTRY_PASS)
    expect(asks).toHaveLength(0)
    await expect(v.fetch({ ...ref, entry: 'Servers/none' })).rejects.toSatisfy(
      (e) => e instanceof VaultError && e.code === 'NOT_FOUND'
    )
    // A missing entry still proved the password: nothing more is asked.
    v.forget()
    asks.push(DB_PASS)
    await expect(v.fetch({ ...ref, entry: 'Servers/none' })).rejects.toThrow(VaultError)
    expect(asks).toHaveLength(0)
    expect(await v.fetch(ref)).toBe(ENTRY_PASS)
    const st = await v.status()
    expect(st.find((s) => s.kind === 'keepassxc')?.version).toMatch(/^\d+\.\d+/)
  },
  120_000
)
