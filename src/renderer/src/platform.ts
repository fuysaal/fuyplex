/**
 * True on Windows, and when the preload is missing (unit tests), so tests keep
 * the Windows behaviour they were written for. Linux and macOS use posix paths.
 */
export function isWindowsUi(): boolean {
  const p = (globalThis as { window?: { fuyplex?: { platform?: string } } }).window?.fuyplex
    ?.platform
  return p === undefined || p === 'win32'
}
