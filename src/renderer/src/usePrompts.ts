import { useCallback, useEffect, useRef, useState } from 'react'
import type { AuthRequest, HostKeyRequest } from '../../shared/types'

export type PromptItem =
  { kind: 'hostKey'; req: HostKeyRequest } | { kind: 'auth'; req: AuthRequest }

export interface Prompts {
  /** Head of the FIFO queue: the only prompt shown. */
  current: PromptItem | null
  /** Answers target the dialog's own request id, never "whatever is at the head". */
  answerHostKey(requestId: string, accept: boolean): void
  answerAuth(requestId: string, value: string | null): void
}

export function usePrompts(): Prompts {
  const [queue, setQueue] = useState<PromptItem[]>([])
  // Source of truth for side effects; state is only a render mirror.
  const ref = useRef<PromptItem[]>([])
  const set = useCallback((next: PromptItem[]): void => {
    ref.current = next
    setQueue(next)
  }, [])

  useEffect(() => {
    const api = window.fuyplex
    const push = (item: PromptItem): void => {
      if (!ref.current.some((x) => x.req.requestId === item.req.requestId)) {
        set([...ref.current, item])
      }
    }
    const offs = [
      api.onHostKeyPrompt((req) => push({ kind: 'hostKey', req })),
      api.onAuthPrompt((req) => push({ kind: 'auth', req })),
      api.onPromptCancelled((id) => set(ref.current.filter((x) => x.req.requestId !== id)))
    ]
    return () => offs.forEach((off) => off())
  }, [set])

  const take = useCallback(
    (requestId: string, kind: PromptItem['kind']): boolean => {
      const item = ref.current.find((x) => x.req.requestId === requestId)
      if (!item || item.kind !== kind) return false
      set(ref.current.filter((x) => x !== item))
      return true
    },
    [set]
  )

  const answerHostKey = useCallback(
    (requestId: string, accept: boolean): void => {
      if (take(requestId, 'hostKey')) void window.fuyplex.answerHostKey(requestId, accept)
    },
    [take]
  )
  const answerAuth = useCallback(
    (requestId: string, value: string | null): void => {
      if (take(requestId, 'auth')) void window.fuyplex.answerAuth(requestId, value)
    },
    [take]
  )

  return { current: queue[0] ?? null, answerHostKey, answerAuth }
}
