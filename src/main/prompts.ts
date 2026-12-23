import { randomUUID } from 'node:crypto'
import { IPC } from '../shared/ipc'
import type { AuthPrompt, HostKeyPrompt } from '../shared/types'
import type { PromptRequest, SshPrompts } from './sessions/ssh'

type Pending = { owner?: number } & (
  | { kind: 'hostKey'; resolve: (v: boolean) => void }
  | { kind: 'auth'; resolve: (v: string | null) => void }
)

/** Brokers SSH prompts to the renderer: emits a request, resolves when the renderer answers. */
export class PromptBroker implements SshPrompts {
  private pending = new Map<string, Pending>()

  /** `owner` names the window a request belongs to; without it events go to every window. */
  constructor(
    private emit: (ch: string, payload: unknown, owner?: number) => void,
    private owner: () => number | undefined = () => undefined
  ) {}

  verifyHostKey(p: HostKeyPrompt): PromptRequest<boolean> {
    const requestId = randomUUID()
    const owner = this.owner()
    const promise = new Promise<boolean>((resolve) => {
      this.pending.set(requestId, { kind: 'hostKey', resolve, owner })
      this.tell(IPC.promptHostKey, { requestId, ...p }, owner)
    })
    return Object.assign(promise, { requestId })
  }

  askSecret(p: AuthPrompt): PromptRequest<string | null> {
    const requestId = randomUUID()
    const owner = this.owner()
    const promise = new Promise<string | null>((resolve) => {
      this.pending.set(requestId, { kind: 'auth', resolve, owner })
      this.tell(IPC.promptAuth, { requestId, ...p }, owner)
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

  /** Every pending request, or only those of one window. */
  cancelAll(owner?: number): void {
    const all = [...this.pending].filter(([, p]) => owner === undefined || p.owner === owner)
    for (const [id] of all) this.pending.delete(id)
    for (const [id, p] of all) this.settleCancelled(id, p)
  }

  private tell(ch: string, payload: unknown, owner?: number): void {
    if (owner === undefined) this.emit(ch, payload)
    else this.emit(ch, payload, owner)
  }

  private settleCancelled(requestId: string, p: Pending): void {
    if (p.kind === 'hostKey') p.resolve(false)
    else p.resolve(null)
    this.tell(IPC.promptCancelled, { requestId }, p.owner)
  }
}
