/** Absolute Windows path: `C:\x`, `C:/x` or UNC `\\server\share\x`. Rejects `\foo`, `C:foo`. */
export function isAbsoluteWinPath(p: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(p) || /^[\\/]{2}[^\\/]+[\\/][^\\/]/.test(p)
}

/** A path on another computer (`\\server\share`): opening it can sign in there with the Windows account. */
export const isNetworkPath = (p: string): boolean => /^[\\/]{2}/.test(p)

/** Absolute local path: a Windows path on Windows, `/…` on Linux and macOS. */
export function isAbsoluteLocalPath(p: string, windows: boolean): boolean {
  return windows ? isAbsoluteWinPath(p) : p.startsWith('/') && !p.includes('\0')
}
