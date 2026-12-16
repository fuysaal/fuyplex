/**
 * Windows Hello (face, fingerprint or PIN) through WinRT's UserConsentVerifier,
 * called from Windows PowerShell 5.1 (it projects WinRT; no native module). The
 * prompt is tied to Fuyplex's window (IUserConsentVerifierInterop), so it shows
 * on top of it instead of behind. Inputs travel in environment variables, never
 * in the command line.
 */
import { execFile } from 'node:child_process'
import path from 'node:path'

export type HelloResult = 'verified' | 'canceled' | 'unavailable' | 'failed'

const LOAD =
  String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation` +
  '`' +
  String.raw`1' } | Select-Object -First 1
$ucv = [Windows.Security.Credentials.UI.UserConsentVerifier, Windows.Security.Credentials.UI, ContentType = WindowsRuntime]
`

const CHECK =
  LOAD +
  String.raw`
$t = $asTask.MakeGenericMethod([Windows.Security.Credentials.UI.UserConsentVerifierAvailability]).Invoke($null, @($ucv::CheckAvailabilityAsync()))
'FUY:' + $t.Result
`

const VERIFY =
  LOAD +
  String.raw`
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
[ComImport, Guid("39E050C3-4E74-441A-8DC0-B81104DF949C"), InterfaceType(ComInterfaceType.InterfaceIsIInspectable)]
public interface IUserConsentVerifierInterop {
  [return: MarshalAs(UnmanagedType.IInspectable)]
  object RequestVerificationForWindowAsync(IntPtr appWindow, [MarshalAs(UnmanagedType.HString)] string message, [In] ref Guid riid);
}
public static class FuyHello {
  public static object Start(object factory, long hwnd, string message) {
    var iid = new Guid("FD596FFD-2318-558F-9DBE-D21DF43764A5");
    return ((IUserConsentVerifierInterop)factory).RequestVerificationForWindowAsync(new IntPtr(hwnd), message, ref iid);
  }
}
'@
$factory = [System.Runtime.InteropServices.WindowsRuntime.WindowsRuntimeMarshal]::GetActivationFactory($ucv)
$op = [FuyHello]::Start($factory, [long]$env:FUY_HWND, $env:FUY_MESSAGE)
$t = $asTask.MakeGenericMethod([Windows.Security.Credentials.UI.UserConsentVerificationResult]).Invoke($null, @($op))
'FUY:' + $t.Result
`

const encoded = (script: string): string => Buffer.from(script, 'utf16le').toString('base64')

function powershell(
  script: string,
  env: Record<string, string>,
  timeoutMs: number
): Promise<string> {
  const exe = path.join(
    process.env.SystemRoot ?? 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe'
  )
  return new Promise((resolve) => {
    execFile(
      exe,
      [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-EncodedCommand',
        encoded(script)
      ],
      { windowsHide: true, timeout: timeoutMs, env: { ...process.env, ...env } },
      (_err, stdout) => resolve(/FUY:(\w+)/.exec(String(stdout))?.[1] ?? '')
    )
  })
}

let available: Promise<boolean> | null = null

/** Windows Hello is set up for this user (cached; false outside Windows). */
export function helloAvailable(): Promise<boolean> {
  if (process.platform !== 'win32') return Promise.resolve(false)
  available ??= powershell(CHECK, {}, 15_000).then((r) => r === 'Available')
  return available
}

/** Maps UserConsentVerificationResult names to what the lock needs. */
export function helloOutcome(raw: string): HelloResult {
  if (raw === 'Verified') return 'verified'
  if (raw === 'Canceled') return 'canceled'
  if (['DeviceNotPresent', 'NotConfiguredForUser', 'DisabledByPolicy', 'DeviceBusy'].includes(raw))
    return 'unavailable'
  return 'failed'
}

/** Shows the Windows Hello prompt over `hwnd` (the window handle as a number). */
export async function helloVerify(hwnd: bigint, message: string): Promise<HelloResult> {
  if (!(await helloAvailable())) return 'unavailable'
  // Two minutes to look at the camera or type the PIN.
  const raw = await powershell(VERIFY, { FUY_HWND: hwnd.toString(), FUY_MESSAGE: message }, 120_000)
  return helloOutcome(raw)
}
