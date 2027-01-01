import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, test, vi } from 'vitest'
import {
  CliMailbox,
  requestCli,
  readSession,
  privateDirectory,
  seal,
  open,
  appendCliAudit
} from '../../src/main/cli/mailbox'
import type { CliRequest } from '../../src/shared/cli'

test('private encrypted filesystem mailbox, replay binding, and closed-app refusal', async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-cli-mailbox-'))
  const dir = path.join(profile, 'cli-local')
  const serve = vi.fn(async () => ({ ok: true as const, hosts: [{ id: 'x', name: 'test' }] }))
  const mailbox = new CliMailbox(dir, serve)
  try {
    expect(await requestCli(dir, { kind: 'hosts' })).toEqual({ ok: false, code: 'APP_CLOSED' })
    mailbox.start()
    const session = readSession(dir)
    const id = 'a'.repeat(32)
    const cipher = seal(session, id, 'request', { secret: 'sensitive-test-argv' })
    expect(cipher).not.toContain('sensitive-test-argv')
    expect(open(session, id, 'request', cipher)).toEqual({ secret: 'sensitive-test-argv' })
    expect(() => open(session, 'b'.repeat(32), 'request', cipher)).toThrow()
    expect(() => open(session, id, 'response', cipher)).toThrow()
    const request: CliRequest = { kind: 'hosts' }
    expect(await requestCli(dir, request)).toEqual({ ok: true, hosts: [{ id: 'x', name: 'test' }] })
    expect(serve).toHaveBeenCalledTimes(1)
    const replayId = 'c'.repeat(32)
    const replayFile = path.join(dir, session.id, 'q-' + replayId)
    const replay = seal(session, replayId, 'request', { at: Date.now(), request })
    fs.writeFileSync(replayFile, replay, { mode: 0o600 })
    await vi.waitFor(() => expect(serve).toHaveBeenCalledTimes(2))
    fs.writeFileSync(replayFile, replay, { mode: 0o600 })
    await vi.waitFor(() => expect(fs.existsSync(replayFile)).toBe(false))
    expect(serve).toHaveBeenCalledTimes(2)
    appendCliAudit(dir, {
      event: 'attempt',
      at: new Date().toISOString(),
      hostId: 'x',
      commandHmacSha256: 'a'.repeat(64),
      argumentCount: 1,
      elevated: false
    })
    expect(fs.readFileSync(path.join(dir, 'audit.jsonl'), 'utf8')).not.toContain(
      'sensitive-test-argv'
    )
    mailbox.stop()
    expect(await requestCli(dir, request)).toEqual({ ok: false, code: 'APP_CLOSED' })
  } finally {
    mailbox.stop()
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}, 30000)

test('refuses an existing non-private mailbox directory before writing endpoint data', () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-cli-acl-'))
  const dir = path.join(profile, 'cli-local')
  try {
    fs.mkdirSync(dir, { mode: 0o755 })
    expect(() => privateDirectory(dir)).toThrow()
    expect(fs.readdirSync(dir)).toEqual([])
  } finally {
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}, 15000)
