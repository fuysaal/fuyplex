import type { IpcMain } from 'electron'
import { OpenSSHAgent, type BaseAgent } from 'ssh2'
import { IPC, type PasswordManagerStatus } from '../../shared/ipc'
import { VAULT_KINDS, isVaultRef, type VaultKind, type VaultTestResult } from '../../shared/vault'
import type { VaultItemsResult, VaultListSource } from '../../shared/vaultItems'
import type { SshAgentKind } from '../../shared/types'
import { agentLabel, resolveAgent } from '../sessions/agents'
import { VaultError, type PasswordManagers } from './index'

/** Comments of the agent's keys; null when it does not answer in time. */
function agentKeys(agent: string | BaseAgent, timeoutMs = 3000): Promise<string[] | null> {
  const a: BaseAgent = typeof agent === 'string' ? new OpenSSHAgent(agent) : agent
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(null), timeoutMs)
    try {
      a.getIdentities((err, keys) => {
        clearTimeout(t)
        if (err || !keys) return resolve(null)
        resolve(
          keys.map((k) => {
            const c = (k as { comment?: unknown }).comment
            return typeof c === 'string' && c !== '' ? c : ((k as { type?: string }).type ?? 'key')
          })
        )
      })
    } catch {
      clearTimeout(t)
      resolve(null)
    }
  })
}

const OFF = 'Password managers are turned off in Settings > Features.'

export function registerPasswordManagerIpc(
  ipcMain: IpcMain,
  d: {
    managers: PasswordManagers
    agentKind: () => SshAgentKind
    /** Settings > Features: when off, no password manager is started. */
    enabled: () => boolean
  }
): void {
  ipcMain.handle(IPC.pwmStatus, async (): Promise<PasswordManagerStatus> => {
    const agent = resolveAgent(d.agentKind())
    const keys = agent ? await agentKeys(agent) : null
    return {
      tools: await d.managers.status(),
      agent: { name: agentLabel(agent), running: keys !== null, keys: keys ?? [] }
    }
  })
  ipcMain.handle(IPC.pwmTest, async (_e, ref: unknown): Promise<VaultTestResult> => {
    if (!isVaultRef(ref)) throw new Error('INVALID_ARGS')
    if (!d.enabled()) return { ok: false, error: OFF }
    try {
      const secret = await d.managers.fetch(ref)
      return secret === ''
        ? { ok: false, error: 'The entry has an empty password.' }
        : { ok: true, length: [...secret].length }
    } catch (e) {
      return {
        ok: false,
        error: e instanceof VaultError ? e.message : 'The password manager failed.'
      }
    }
  })
  ipcMain.handle(IPC.pwmItems, async (_e, p: unknown): Promise<VaultItemsResult> => {
    const r = (typeof p === 'object' && p !== null ? p : {}) as Record<string, unknown>
    if (!VAULT_KINDS.includes(r.kind as VaultKind)) throw new Error('INVALID_ARGS')
    const src: VaultListSource = { kind: r.kind as VaultKind }
    if (src.kind === 'keepassxc') {
      // The same checks as a saved reference (no option-like or multi-line paths).
      const ref = { kind: 'keepassxc', database: r.database, entry: 'x', keyFile: r.keyFile }
      if (!isVaultRef(ref) || ref.kind !== 'keepassxc') throw new Error('INVALID_ARGS')
      src.database = ref.database
      src.keyFile = ref.keyFile
    }
    if (!d.enabled()) return { ok: false, error: OFF }
    try {
      return { ok: true, items: await d.managers.items(src) }
    } catch (e) {
      return {
        ok: false,
        error: e instanceof VaultError ? e.message : 'The password manager failed.'
      }
    }
  })
  ipcMain.handle(IPC.pwmForget, () => d.managers.forget())
}
