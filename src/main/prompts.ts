import { randomUUID } from 'node:crypto'
import { IPC } from '../shared/ipc'
import type { AuthPrompt, HostKeyPrompt } from '../shared/types'
import type { PromptRequest, SshPrompts } from './sessions/ssh'

type Pending =
  | { kind: 'hostKey'; resolve: (v: boolean) => void }
  | { kind: 'auth'; resolve: (v: string | null) => void }

/** Brokers SSH prompts to the renderer: emits a request, resolves when the renderer answers. */
export class PromptBroker implements SshPrompts {
  private pending = new Map<string, Pending>()

  constructor(private emit: (ch: string, payload: unknown) => void) {}

  verifyHostKey(p: HostKeyPrompt): PromptRequest<boolean> {
    const requestId = randomUUID()
    const promise = new Promise<boolean>((resolve) => {
      this.pending.set(requestId, { kind: 'hostKey', resolve })
      this.emit(IPC.promptHostKey, { requestId, ...p })
    })
    return Object.assign(promise, { requestId })
  }

  askSecret(p: AuthPrompt): PromptRequest<string | null> {
    const requestId = randomUUID()
    const promise = new Promise<string | null>((resolve) => {
      this.pending.set(requestId, { kind: 'auth', resolve })
      this.emit(IPC.promptAuth, { requestId, ...p })
    })
    return Object.assign(promise, { requestId })
  }

  /** Unknown requestId, a request of another kind, or a value of the wrong type is ignored. */
  answer(requestId: string, kind: Pending['kind'], value: unknown): void {
    const p = this.pending.get(requestId)
    if (!p || p.kind !== kind) return
    if (p.kind === 'hostKey') {
      if (typeof value !== 'boolean') return
      this.pending.delete(requestId)
      p.resolve(value)
    } else {
      if (value !== null && typeof value !== 'string') return
      this.pending.delete(requestId)
      p.resolve(value)
    }
  }

  /** Resolve one pending request as declined/cancelled and tell the renderer to close its dialog. */
  cancel(requestId: string): void {
    const p = this.pending.get(requestId)
    if (!p) return
    this.pending.delete(requestId)
    this.settleCancelled(requestId, p)
  }

  cancelAll(): void {
    const all = [...this.pending]
    this.pending.clear()
    for (const [id, p] of all) this.settleCancelled(id, p)
  }

  private settleCancelled(requestId: string, p: Pending): void {
    if (p.kind === 'hostKey') p.resolve(false)
    else p.resolve(null)
    this.emit(IPC.promptCancelled, { requestId })
  }
}
