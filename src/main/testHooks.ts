/**
 * Test-only switches (FUYPLEX_E2E and the overrides that ride on it) work only
 * when Electron runs the source folder (`electron .`, as Playwright does). An
 * installed Fuyplex ignores them, so setting environment variables can never
 * bypass Group Policy or swap the program Remote Desktop starts.
 */
export function testHooksAllowed(env: Record<string, string | undefined> = process.env): boolean {
  return env.FUYPLEX_E2E === '1' && (process as { defaultApp?: boolean }).defaultApp === true
}

/** Chromium / Node switches that open a debugger or the DevTools protocol. */
export const DEBUG_SWITCHES = [
  'remote-debugging-port',
  'remote-debugging-pipe',
  'remote-debugging-address',
  'inspect',
  'inspect-brk',
  'inspect-port',
  'js-flags'
]
