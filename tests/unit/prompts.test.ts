import { expect, test, vi } from 'vitest'
import { PromptBroker } from '../../src/main/prompts'
import { IPC } from '../../src/shared/ipc'

const HK = { host: 'h', port: 22, fingerprint: 'SHA256:x', kind: 'new' as const, previous: null }
const AP = { title: 'Password', prompt: 'Password for a@h', echo: false }

function setup(): { broker: PromptBroker; emit: ReturnType<typeof vi.fn> } {
  const emit = vi.fn()
  return { broker: new PromptBroker(emit), emit }
}

test('host key prompt is emitted with a requestId and resolved by answer', async () => {
  const { broker, emit } = setup()
  const p = broker.verifyHostKey(HK)
  expect(emit).toHaveBeenCalledWith(IPC.promptHostKey, { requestId: expect.any(String), ...HK })
  const { requestId } = emit.mock.calls[0][1]
  broker.answer(requestId, 'hostKey', true)
  expect(await p).toBe(true)
})

test('auth prompt resolves with string or null', async () => {
  const { broker, emit } = setup()
  const a = broker.askSecret(AP)
  const b = broker.askSecret(AP)
  expect(emit).toHaveBeenCalledWith(IPC.promptAuth, { requestId: expect.any(String), ...AP })
  const [ida, idb] = emit.mock.calls.map((c) => c[1].requestId)
  expect(ida).not.toBe(idb)
  broker.answer(ida, 'auth', 'secret')
  broker.answer(idb, 'auth', null)
  expect(await a).toBe('secret')
  expect(await b).toBeNull()
})

test('unknown ids and wrongly typed answers are ignored', async () => {
  const { broker, emit } = setup()
  const hk = broker.verifyHostKey(HK)
  const au = broker.askSecret(AP)
  const [hid, aid] = emit.mock.calls.map((c) => c[1].requestId)
  broker.answer('nope', 'hostKey', true)
  broker.answer(hid, 'hostKey', 'yes')
  broker.answer(aid, 'auth', 5)
  broker.answer(aid, 'auth', true)
  const settled = vi.fn()
  hk.then(settled)
  au.then(settled)
  await Promise.resolve()
  expect(settled).not.toHaveBeenCalled()
  broker.answer(hid, 'hostKey', false)
  broker.answer(aid, 'auth', 'pw')
  expect(await hk).toBe(false)
  expect(await au).toBe('pw')
  // already answered: second answer is ignored
  broker.answer(aid, 'auth', 'other')
})

test('cancelAll resolves host keys false and auth null', async () => {
  const { broker } = setup()
  const hk = broker.verifyHostKey(HK)
  const au = broker.askSecret(AP)
  broker.cancelAll()
  expect(await hk).toBe(false)
  expect(await au).toBeNull()
})

test('requests carry their requestId for per-session tracking', () => {
  const { broker, emit } = setup()
  const hk = broker.verifyHostKey(HK)
  const au = broker.askSecret(AP)
  const [hid, aid] = emit.mock.calls.map((c) => c[1].requestId)
  expect(hk.requestId).toBe(hid)
  expect(au.requestId).toBe(aid)
})

test('cancel resolves one request, emits prompt:cancelled, leaves others pending', async () => {
  const { broker, emit } = setup()
  const hk = broker.verifyHostKey(HK)
  const au = broker.askSecret(AP)
  const [hid, aid] = emit.mock.calls.map((c) => c[1].requestId)
  broker.cancel(hid)
  expect(await hk).toBe(false)
  expect(emit).toHaveBeenLastCalledWith(IPC.promptCancelled, { requestId: hid })
  const calls = emit.mock.calls.length
  broker.cancel(hid) // already gone: no second event
  broker.cancel('nope')
  expect(emit.mock.calls.length).toBe(calls)
  broker.answer(aid, 'auth', 'pw')
  expect(await au).toBe('pw')
})

test('cancelAll emits prompt:cancelled for every pending request', async () => {
  const { broker, emit } = setup()
  void broker.verifyHostKey(HK)
  void broker.askSecret(AP)
  const ids = emit.mock.calls.map((c) => c[1].requestId)
  broker.cancelAll()
  const cancelled = emit.mock.calls.filter((c) => c[0] === IPC.promptCancelled).map((c) => c[1])
  expect(cancelled).toEqual(ids.map((requestId) => ({ requestId })))
})

test('answers are kind-checked: auth ids ignore booleans, host-key ids ignore strings/null', async () => {
  const { broker, emit } = setup()
  const hk = broker.verifyHostKey(HK)
  const au = broker.askSecret(AP)
  const [hid, aid] = emit.mock.calls.map((c) => c[1].requestId)
  broker.answer(aid, 'auth', true)
  broker.answer(aid, 'auth', false)
  broker.answer(hid, 'hostKey', null)
  broker.answer(hid, 'hostKey', 'x')
  const settled = vi.fn()
  void hk.then(settled)
  void au.then(settled)
  await Promise.resolve()
  expect(settled).not.toHaveBeenCalled()
  broker.answer(hid, 'hostKey', true)
  broker.answer(aid, 'auth', null)
  expect(await hk).toBe(true)
  expect(await au).toBeNull()
})

test('answer is kind-checked by the channel: authAnswer cannot resolve a host-key request', async () => {
  const { broker, emit } = setup()
  const hk = broker.verifyHostKey(HK)
  const au = broker.askSecret(AP)
  const [hid, aid] = emit.mock.calls.map((c) => c[1].requestId)
  broker.answer(hid, 'auth', null)
  broker.answer(aid, 'hostKey', true)
  const settled = vi.fn()
  void hk.then(settled)
  void au.then(settled)
  await Promise.resolve()
  expect(settled).not.toHaveBeenCalled()
  broker.answer(hid, 'hostKey', true)
  broker.answer(aid, 'auth', 'pw')
  expect(await hk).toBe(true)
  expect(await au).toBe('pw')
})
