import path from 'node:path'
import { parseCliArgs, type CliFailure } from '../../shared/cli'
import { CLI_FOLDER, defaultCliProfile, requestCli } from './mailbox'

const HELP =
  'Usage: fuyplex hosts [--json] | fuyplex exec HOST [--json] [--timeout 30] [--retry 2] [--elevate|--no-elevate] -- COMMAND [ARGS...]'
const ERRORS: Record<CliFailure, string> = {
  INVALID_ARGS: 'Invalid arguments.',
  CLI_DISABLED: 'CLI is disabled or unavailable by policy.',
  APP_CLOSED: 'No enabled, unlocked Fuyplex CLI session. Open the app and enable CLI.',
  LOCKED: 'Fuyplex is locked.',
  HOST_NOT_ALLOWED: 'This saved SSH host is not allowed for CLI.',
  AMBIGUOUS_HOST: 'Host name is ambiguous; use its ID.',
  INTERACTION_REQUIRED: 'Login needs interaction. Use the Fuyplex window.',
  POLICY_DENIED: 'Security or project policy requires the Fuyplex window.',
  UNSUPPORTED_HOST: 'This host configuration needs the graphical SSH session.',
  ELEVATION_NOT_ALLOWED: 'Explicit non-interactive sudo is not permitted for this host.',
  HOST_KEY_REFUSED: 'Unknown or changed host key. Verify in the Fuyplex window.',
  AUTHENTICATION_FAILED: 'SSH authentication failed.',
  CONNECT_FAILED: 'Connection failed before command dispatch.',
  DISCONNECTED_AFTER_SEND: 'Connection failed after command dispatch. The command was NOT retried.',
  TIMEOUT: 'Command timed out; it may already have run.',
  OUTPUT_LIMIT: 'Remote output exceeded the CLI limit.',
  BUSY: 'Too many CLI requests.',
  AUDIT_UNAVAILABLE:
    'Local audit unavailable. If dispatch already occurred, the command may have run; do not retry blindly.',
  CANCELLED: 'CLI request cancelled.',
  IPC_FAILED: 'Local CLI communication failed.'
}
const out = (stream: NodeJS.WritableStream, data: string | Buffer): Promise<void> =>
  new Promise((resolve, reject) => stream.write(data, (err) => (err ? reject(err) : resolve())))

export async function runCli(argv: string[]): Promise<number> {
  if (argv.length === 1 && ['--help', '-h'].includes(argv[0])) {
    await out(process.stdout, HELP + '\n')
    return 0
  }
  const invocation = parseCliArgs(argv)
  if (!invocation) {
    await out(process.stderr, HELP + '\n')
    return 2
  }
  const ctrl = new AbortController()
  const cancel = (): void => ctrl.abort()
  process.once('SIGINT', cancel)
  try {
    const profile = process.env.FUYPLEX_CLI_PROFILE || defaultCliProfile()
    const result = await requestCli(path.join(profile, CLI_FOLDER), invocation.request, ctrl.signal)
    if (!result.ok) {
      const detail = ERRORS[result.code] ?? ERRORS.IPC_FAILED
      if (invocation.json)
        await out(
          process.stdout,
          JSON.stringify({ ok: false, code: result.code, error: detail }) + '\n'
        )
      else await out(process.stderr, result.code + ': ' + detail + '\n')
      return result.code === 'CANCELLED' ? 130 : 125
    }
    if ('hosts' in result) {
      await out(
        process.stdout,
        invocation.json
          ? JSON.stringify(result.hosts) + '\n'
          : result.hosts.map((h) => h.id + '\t' + h.name).join('\n') + '\n'
      )
      return 0
    }
    const stdout = Buffer.from(result.stdout, 'base64')
    const stderr = Buffer.from(result.stderr, 'base64')
    if (invocation.json)
      await out(
        process.stdout,
        JSON.stringify({
          ok: true,
          stdout: stdout.toString('utf8'),
          stderr: stderr.toString('utf8'),
          exitCode: result.exitCode
        }) + '\n'
      )
    else {
      await out(process.stdout, stdout)
      await out(process.stderr, stderr)
    }
    return result.exitCode
  } finally {
    process.removeListener('SIGINT', cancel)
  }
}
