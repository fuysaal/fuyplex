import type { Host, Settings } from '../../shared/types'
import type { Policy } from '../policy'
import {
  cliFailure,
  remoteCliCommand,
  type CliRequest,
  type CliResult,
  type CliFailure
} from '../../shared/cli'
import { inScope } from '../../shared/scope'
import { createHmac, randomBytes } from 'node:crypto'

export interface CliAudit {
  at: string
  event: 'attempt' | 'result'
  hostId: string
  commandHmacSha256: string
  argumentCount: number
  elevated: boolean
  outcome?: string
}
export interface CliServiceDeps {
  settings(): Settings
  locked(): boolean
  policy(): Policy
  hosts(): Host[]
  scope(): readonly string[] | null
  /** Check and record locally; throwing fails closed before a command is dispatched. */
  audit(entry: CliAudit): void
  execute(
    host: Host,
    command: string,
    options: Extract<CliRequest, { kind: 'exec' }>,
    signal: AbortSignal,
    permitted: () => boolean
  ): Promise<CliResult>
}
type Authorization = { ok: true; host: Host } | { ok: false; code: CliFailure }

export class CliService {
  private readonly running = new Set<AbortController>()
  private readonly auditKey = randomBytes(32)
  constructor(private readonly d: CliServiceDeps) {}
  cancelAll(): void {
    for (const ctrl of this.running) ctrl.abort()
  }
  private access(): CliFailure | null {
    if (this.d.locked()) return 'LOCKED'
    const settings = this.d.settings()
    const policy = this.d.policy()
    if (!settings.cliEnabled || policy.disableCli) return 'CLI_DISABLED'
    // These policies require interactive facilities not supported by this first CLI.
    if (policy.requireSecurityCheck || policy.requireSessionLogging) return 'POLICY_DENIED'
    return null
  }
  private authorize(req: Extract<CliRequest, { kind: 'exec' }>, expected?: Host): Authorization {
    const access = this.access()
    if (access) return { ok: false, code: access }
    const settings = this.d.settings()
    const hosts = this.d.hosts()
    const byId = hosts.find((h) => h.id === req.host)
    const matches = hosts.filter((h) => h.name.toLowerCase() === req.host.toLowerCase())
    if (!byId && matches.length > 1) return { ok: false, code: 'AMBIGUOUS_HOST' }
    const host = byId ?? matches[0]
    if (!host || !settings.cliHostIds.includes(host.id))
      return { ok: false, code: 'HOST_NOT_ALLOWED' }
    // Do not reuse authorization after edits to a saved host.
    if (expected && JSON.stringify(host) !== JSON.stringify(expected))
      return { ok: false, code: 'HOST_NOT_ALLOWED' }
    if (
      host.protocol !== 'ssh' ||
      host.systemSsh ||
      host.auth === 'kerberos' ||
      host.vault ||
      host.jumpHostId ||
      host.proxy
    )
      return { ok: false, code: 'UNSUPPORTED_HOST' }
    if (settings.productionGuard && host.tag === 'prod') return { ok: false, code: 'POLICY_DENIED' }
    const scope = settings.projectModeEnabled && settings.scopeWarnings ? this.d.scope() : null
    if (scope && !inScope(host.host, scope)) return { ok: false, code: 'POLICY_DENIED' }
    if (host.username.toLowerCase() === 'root' && !settings.cliElevateHostIds.includes(host.id))
      return { ok: false, code: 'ELEVATION_NOT_ALLOWED' }
    if (req.elevate && (!settings.cliElevateHostIds.includes(host.id) || host.elevate !== 'sudo'))
      return { ok: false, code: 'ELEVATION_NOT_ALLOWED' }
    return { ok: true, host }
  }
  async run(req: CliRequest, externalSignal?: AbortSignal): Promise<CliResult> {
    const access = this.access()
    if (access) return cliFailure(access)
    if (req.kind === 'hosts') {
      const s = this.d.settings()
      return {
        ok: true,
        hosts: this.d
          .hosts()
          .filter((h) => h.protocol === 'ssh' && s.cliHostIds.includes(h.id))
          .map(({ id, name }) => ({ id, name }))
      }
    }
    const auth = this.authorize(req)
    if (!auth.ok) return cliFailure(auth.code)
    if (this.running.size >= 4) return cliFailure('BUSY')
    const ctrl = new AbortController()
    if (externalSignal?.aborted) return cliFailure('CANCELLED')
    const cancel = (): void => ctrl.abort()
    externalSignal?.addEventListener('abort', cancel, { once: true })
    this.running.add(ctrl)
    const audit: Omit<CliAudit, 'event' | 'at'> = {
      hostId: auth.host.id,
      // Arbitrary arguments may contain secrets: record a digest, never raw command/output.
      commandHmacSha256: createHmac('sha256', this.auditKey)
        .update(JSON.stringify(req.args))
        .digest('hex'),
      argumentCount: req.args.length,
      elevated: req.elevate
    }
    try {
      try {
        this.d.audit({ ...audit, event: 'attempt', at: new Date().toISOString() })
      } catch {
        return cliFailure('AUDIT_UNAVAILABLE')
      }
      let result: CliResult
      try {
        result = await this.d.execute(
          auth.host,
          remoteCliCommand(req.args, req.elevate),
          req,
          ctrl.signal,
          () => !ctrl.signal.aborted && this.authorize(req, auth.host).ok
        )
      } catch {
        result = cliFailure('CONNECT_FAILED')
      }
      try {
        this.d.audit({
          ...audit,
          event: 'result',
          at: new Date().toISOString(),
          outcome:
            result.ok && 'exitCode' in result
              ? String(result.exitCode)
              : result.ok
                ? 'ok'
                : result.code
        })
      } catch {
        return cliFailure('AUDIT_UNAVAILABLE')
      }
      return result
    } finally {
      externalSignal?.removeEventListener('abort', cancel)
      this.running.delete(ctrl)
    }
  }
}
