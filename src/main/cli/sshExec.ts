import type { Client, ClientChannel } from 'ssh2'
import { connectSsh, type SshDeps, type SshLink, type SshTarget } from '../sessions/ssh'
import {
  CLI_OUTPUT_LIMIT,
  cliFailure,
  type CliFailure,
  type CliRequest,
  type CliResult
} from '../../shared/cli'

type ExecOptions = Extract<CliRequest, { kind: 'exec' }>
interface Attempt {
  result: CliResult
  retryable: boolean
}
export type Connector = typeof connectSsh
const transient = new Set([
  'host not found',
  'connection refused',
  'no route to this host (is it on?)',
  'connection timed out',
  'connection closed'
])

/** Only remote exec channels. No interactive UI, no local shell, forwards or agent forwarding. */
export async function runSshCli(
  target: SshTarget,
  deps: Omit<SshDeps, 'prompts'>,
  command: string,
  options: ExecOptions,
  signal: AbortSignal,
  permitted: () => boolean,
  connect: Connector = connectSsh
): Promise<CliResult> {
  const deadline = Date.now() + options.timeout * 1000
  const safeTarget: SshTarget = {
    ...target,
    forwards: [],
    x11: null,
    agentForward: false,
    elevate: null,
    rootSecret: null,
    secretFrom: null
  }
  for (let n = 0; n <= options.retries; n++) {
    if (signal.aborted || !permitted()) return cliFailure('CANCELLED')
    if (Date.now() >= deadline) return cliFailure('TIMEOUT')
    const attempt = await runAttempt(
      safeTarget,
      deps,
      command,
      deadline,
      signal,
      permitted,
      connect
    )
    if (!attempt.retryable || n === options.retries) return attempt.result
  }
  return cliFailure('CONNECT_FAILED')
}

function runAttempt(
  target: SshTarget,
  deps: Omit<SshDeps, 'prompts'>,
  command: string,
  deadline: number,
  signal: AbortSignal,
  permitted: () => boolean,
  connect: Connector
): Promise<Attempt> {
  return new Promise((resolve) => {
    let link: SshLink | undefined
    let channel: ClientChannel | undefined
    let sent = false
    let settled = false
    let keyRefused = false
    let interaction = false
    let exit: number | undefined
    let size = 0
    const stdout: Buffer[] = []
    const stderr: Buffer[] = []
    const done = (result: CliResult, retryable = false): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      clearInterval(guard)
      signal.removeEventListener('abort', cancel)
      try {
        channel?.close()
      } catch {
        /* already closed */
      }
      link?.finish(null)
      resolve({ result, retryable: retryable && !sent })
    }
    const failure = (code: CliFailure, retryable = false): void => done(cliFailure(code), retryable)
    const cancel = (): void => failure('CANCELLED')
    const timer = setTimeout(() => failure('TIMEOUT'), Math.max(1, deadline - Date.now()))
    const guard = setInterval(() => {
      if (!permitted()) cancel()
    }, 100)
    signal.addEventListener('abort', cancel, { once: true })
    if (signal.aborted || !permitted()) {
      cancel()
      return
    }
    const append = (list: Buffer[], data: Buffer): void => {
      size += data.length
      if (size > CLI_OUTPUT_LIMIT) {
        failure('OUTPUT_LIMIT')
        return
      }
      if (!settled) list.push(Buffer.from(data))
    }
    const onReady = (client: Client): void => {
      if (settled) return
      if (signal.aborted || !permitted()) {
        cancel()
        return
      }
      // Once the request is sent, even an exec callback error is ambiguous: never retry.
      sent = true
      try {
        client.exec(command, { pty: false }, (error, ch) => {
          if (settled) {
            try {
              ch?.close()
            } catch {
              /* closed */
            }
            return
          }
          if (error) {
            failure('DISCONNECTED_AFTER_SEND')
            return
          }
          channel = ch
          ch.on('data', (b: Buffer) => append(stdout, b))
          ch.stderr.on('data', (b: Buffer) => append(stderr, b))
          ch.on('exit', (code: number) => {
            if (Number.isInteger(code)) exit = code
          })
          ch.on('error', () => failure('DISCONNECTED_AFTER_SEND'))
          ch.on('close', (code?: number) => {
            const final = exit ?? code
            if (!Number.isInteger(final) || final === undefined || final < 0 || final > 255) {
              failure('DISCONNECTED_AFTER_SEND')
              return
            }
            done({
              ok: true,
              exitCode: final,
              stdout: Buffer.concat(stdout).toString('base64'),
              stderr: Buffer.concat(stderr).toString('base64')
            })
          })
          ch.end() // no stdin: a remote prompt must not wait for local input
        })
      } catch {
        failure('DISCONNECTED_AFTER_SEND')
      }
    }
    try {
      link = connect(
        safeWithoutForwarding(target),
        {
          ...deps,
          prompts: {
            verifyHostKey: async () => {
              keyRefused = true
              return false
            },
            askSecret: async () => {
              interaction = true
              return null
            }
          }
        },
        {
          info: () => {},
          ready: onReady,
          error: (reason) => {
            if (keyRefused || reason.startsWith('HOST KEY CHANGED')) failure('HOST_KEY_REFUSED')
            else if (interaction) failure('INTERACTION_REQUIRED')
            else if (sent) failure('DISCONNECTED_AFTER_SEND')
            else if (reason === 'authentication failed') failure('AUTHENTICATION_FAILED')
            else failure('CONNECT_FAILED', transient.has(reason))
          },
          ended: () => {
            if (!settled) failure(sent ? 'DISCONNECTED_AFTER_SEND' : 'CONNECT_FAILED', !sent)
          }
        }
      )
      if (settled) link.finish(null)
    } catch {
      failure('CONNECT_FAILED')
    }
  })
}
const safeWithoutForwarding = (target: SshTarget): SshTarget => ({
  ...target,
  forwards: [],
  x11: null,
  agentForward: false,
  elevate: null,
  rootSecret: null,
  secretFrom: null
})
