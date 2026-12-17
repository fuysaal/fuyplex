/**
 * Shell commands for E2E tests: PowerShell on Windows, bash on Linux / macOS
 * (the global setup gives bash a plain `user@host:dir$ ` prompt).
 * Terminal text helpers in the specs lower-case what they read.
 */
export const WIN = process.platform === 'win32'
export const MAC = process.platform === 'darwin'
/** A shortcut as the app shows it: "Ctrl+Alt+9" on Windows / Linux, "⌘+⌥+9" on macOS. */
export const keyLabel = (label: string): string =>
  MAC
    ? label
        .split('+')
        .map((k) => ({ Ctrl: '⌘', Alt: '⌥', Shift: '⇧' })[k] ?? k)
        .join('+')
    : label

/** Prints `text` (double-quoted, so `sum()` inside it is expanded). */
export const echo = (text: string): string => (WIN ? `Write-Output "${text}"` : `echo "${text}"`)
/** `a + b` worked out by the shell, inside a double-quoted string. */
export const sum = (a: number, b: number): string => (WIN ? `$(${a}+${b})` : `$((${a}+${b}))`)
/** Waits `sec` seconds, then prints `text`. */
export const sleepThen = (sec: number, text: string): string =>
  WIN ? `Start-Sleep ${sec}; "${text}"` : `sleep ${sec}; echo "${text}"`
/** Writes an OSC sequence (`52;c;…`, `9;…`) to the terminal. */
export const osc = (body: string): string =>
  WIN ? `Write-Host -NoNewline "$([char]27)]${body}$([char]7)"` : `printf '\\033]${body}\\007'`
/** Waits, then writes an OSC sequence. */
export const sleepOsc = (sec: number, body: string): string =>
  WIN ? `Start-Sleep ${sec}; ${osc(body)}` : `sleep ${sec}; ${osc(body)}`
/** A command that runs until interrupted, and what its output looks like. */
export const forever = WIN ? 'ping -t 127.0.0.1' : 'ping 127.0.0.1'
export const foreverRe = /ttl=/i
/** 5000 lines row-1 … row-5000. */
export const rows5000 = WIN ? '1..5000 | ForEach-Object { "row-$_" }' : 'seq -f "row-%g" 1 5000'
/** Goes to a system folder, and the (lower-cased) prompt that shows it. */
export const cdSystem = WIN ? 'cd $env:SystemRoot' : 'cd /usr'
export const systemPromptRe = WIN ? /ps c:\\windows>/ : /:\/usr\$ ?$/m
/** Prints the current folder as `where=<path>`. */
export const echoPwd = WIN ? 'Write-Output "where=$($PWD.Path)"' : 'echo "where=$PWD"'
export const whereSystem = WIN ? 'where=c:\\windows' : 'where=/usr'
/** Any ready prompt of the default shell (lower-cased or not). */
export const promptRe = WIN ? /ps [a-z]:\\/i : /\$ ?$/m
