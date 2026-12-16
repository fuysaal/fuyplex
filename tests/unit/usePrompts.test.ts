// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import { usePrompts } from '../../src/renderer/src/usePrompts'

type Cb<T> = (p: T) => void
let hostKey: Cb<unknown>
let auth: Cb<unknown>
let cancelled: Cb<string>
const api = {
  onHostKeyPrompt: vi.fn((cb: Cb<unknown>) => ((hostKey = cb), () => {})),
  onAuthPrompt: vi.fn((cb: Cb<unknown>) => ((auth = cb), () => {})),
  onPromptCancelled: vi.fn((cb: Cb<string>) => ((cancelled = cb), () => {})),
  answerHostKey: vi.fn(async () => {}),
  answerAuth: vi.fn(async () => {})
}

beforeEach(() => {
  vi.clearAllMocks()
  ;(globalThis as unknown as { window: { fuyplex: unknown } }).window.fuyplex = api
})

const HK = (requestId: string): unknown => ({
  requestId,
  host: 'h',
  port: 22,
  fingerprint: 'fp',
  kind: 'new',
  previous: null
})
const AU = (requestId: string): unknown => ({ requestId, title: 't', prompt: 'p', echo: false })

test('FIFO: head is the first prompt; next appears after answering', () => {
  const { result } = renderHook(() => usePrompts())
  act(() => {
    hostKey(HK('a'))
    auth(AU('b'))
  })
  expect(result.current.current?.req.requestId).toBe('a')
  act(() => result.current.answerHostKey('a', true))
  expect(result.current.current?.req.requestId).toBe('b')
})

test('cancelling a non-head prompt keeps the head', () => {
  const { result } = renderHook(() => usePrompts())
  act(() => {
    hostKey(HK('a'))
    auth(AU('b'))
  })
  act(() => cancelled('b'))
  expect(result.current.current?.req.requestId).toBe('a')
  act(() => cancelled('a'))
  expect(result.current.current).toBeNull()
})

test('answer by id sends that id even if the queue changed, exactly once', () => {
  const { result } = renderHook(() => usePrompts())
  act(() => {
    hostKey(HK('a'))
    auth(AU('b'))
  })
  const answerA = result.current.answerHostKey
  act(() => cancelled('a')) // head A cancelled; B is now head
  act(() => answerA('a', true)) // stale click on A's dialog
  expect(api.answerHostKey).not.toHaveBeenCalled()
  expect(api.answerAuth).not.toHaveBeenCalled()
  expect(result.current.current?.req.requestId).toBe('b')
  act(() => {
    result.current.answerAuth('b', 'pw')
    result.current.answerAuth('b', 'pw')
  })
  expect(api.answerAuth).toHaveBeenCalledTimes(1)
  expect(api.answerAuth).toHaveBeenCalledWith('b', 'pw')
})
