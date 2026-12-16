/**
 * What "Search settings" finds. `text` is the setting's label exactly as its pane shows
 * it (the result scrolls to that text); `terms` are other words people search with.
 * tests/unit/settingsSearch.test.ts checks every label of the panes is listed here and
 * that each `text` is really in its pane.
 */
export interface SettingsEntry {
  pane: string
  text: string
  terms?: string
}

export const SETTINGS_INDEX: readonly SettingsEntry[] = [
  // General
  { pane: 'General', text: 'Shell', terms: 'powershell cmd bash wsl git default terminal' },
  { pane: 'General', text: 'Start folder for new terminals', terms: 'directory cwd home path' },
  {
    pane: 'General',
    text: 'Copy text as soon as it is selected',
    terms: 'clipboard copy on select'
  },
  {
    pane: 'General',
    text: 'Ask before pasting text with several lines',
    terms: 'paste warning multi-line multiline confirm'
  },
  {
    pane: 'General',
    text: 'PRODUCTION hosts: always ask before a multi-line paste',
    terms: 'production guard prod confirm agent'
  },
  {
    pane: 'General',
    text: 'Desktop notifications from programs',
    terms: 'notify bell osc 9 777 toast'
  },
  { pane: 'General', text: 'Mark a tab when it rings the bell', terms: 'attention badge bell tab' },
  { pane: 'General', text: 'Ask before closing Fuyplex', terms: 'confirm close quit exit' },
  { pane: 'General', text: 'Ctrl+click opens web addresses', terms: 'links url hyperlink browser' },
  {
    pane: 'General',
    text: 'Keep a local error report',
    terms: 'crash errors bug report diagnostics support'
  },
  { pane: 'General', text: 'Show images that programs print', terms: 'sixel iterm2 inline images' },
  {
    pane: 'General',
    text: 'Draw terminals with the graphics card',
    terms: 'gpu webgl acceleration flicker rendering'
  },
  {
    pane: 'General',
    text: 'Record every session to a text file',
    terms: 'logging logs session log'
  },
  { pane: 'General', text: 'Log folder', terms: 'logs directory path' },
  {
    pane: 'General',
    text: 'Seal each finished log with a SHA-256',
    terms: 'checksum hash integrity evidence'
  },
  {
    pane: 'General',
    text: 'Also record sessions with timing and colours',
    terms: 'asciinema cast replay'
  },
  { pane: 'General', text: 'Mask secrets', terms: 'redact passwords tokens keys logs' },
  { pane: 'General', text: 'Keep logs for', terms: 'retention delete old logs days' },
  { pane: 'General', text: 'Days to keep', terms: 'retention custom days' },

  // Appearance
  {
    pane: 'Appearance',
    text: 'Show a search box in the title bar',
    terms: 'command palette ctrl+k'
  },
  {
    pane: 'Appearance',
    text: 'Font',
    terms:
      'typeface font family meslo menlo mac jetbrains fira cascadia hack source code pro plex ubuntu iosevka consolas dejavu'
  },
  { pane: 'Appearance', text: 'Font size', terms: 'zoom text size bigger smaller' },
  { pane: 'Appearance', text: 'Theme', terms: 'dark light mode' },
  { pane: 'Appearance', text: 'Accent colour', terms: 'color accent highlight' },
  { pane: 'Appearance', text: 'Terminal colours', terms: 'color scheme palette theme' },
  {
    pane: 'Appearance',
    text: 'Colour file lists (ls -l, dir) in every terminal',
    terms: 'color ls dir folders directories links executables listing ls_colors mac'
  },
  { pane: 'Appearance', text: 'Cursor', terms: 'caret block bar underline' },
  { pane: 'Appearance', text: 'Blinking cursor', terms: 'blink caret' },
  { pane: 'Appearance', text: 'Line height', terms: 'spacing lines' },
  { pane: 'Appearance', text: 'Letter spacing (px)', terms: 'character spacing' },
  {
    pane: 'Appearance',
    text: 'Scrollback (lines kept per terminal)',
    terms: 'history buffer lines'
  },

  // Prompt
  { pane: 'Prompt', text: 'Style', terms: 'prompt ps1 look macos linux minimal' },
  { pane: 'Prompt', text: 'Template', terms: 'custom prompt ps1 user host cwd' },
  { pane: 'Prompt', text: 'Colours (name green, folder blue)', terms: 'prompt colors' },

  // Features
  {
    pane: 'Features',
    text: 'Restore tabs, splits, connections and folders on start',
    terms: 'session restore reopen'
  },
  { pane: 'Features', text: 'Workspaces (saved layouts', terms: 'layouts workspace' },
  {
    pane: 'Features',
    text: 'System-wide shortcut shows or hides Fuyplex',
    terms: 'global hotkey quake'
  },
  {
    pane: 'Features',
    text: 'Notify when a long command finishes',
    terms: 'command notification done'
  },
  { pane: 'Features', text: 'Commands longer than (seconds)', terms: 'long command threshold' },
  { pane: 'Features', text: 'Button bar under the tabs', terms: 'snippets macros buttons' },
  { pane: 'Features', text: 'Find in all terminals', terms: 'global search ctrl+shift+f' },
  {
    pane: 'Features',
    text: 'Highlight words and addresses in output',
    terms: 'highlighting regex colour rules ip'
  },
  {
    pane: 'Features',
    text: 'SFTP: edit remote files in a local editor',
    terms: 'remote edit vscode notepad'
  },
  { pane: 'Features', text: 'Editor', terms: 'external editor program' },
  {
    pane: 'Features',
    text: 'Project (engagement) mode',
    terms: 'pentest engagement evidence scope'
  },
  {
    pane: 'Features',
    text: "Warn when a connection is outside the active project's scope",
    terms: 'scope warning'
  },
  { pane: 'Features', text: 'Local AI assistant', terms: 'ollama llm ai ctrl+shift+i' },
  {
    pane: 'Features',
    text: 'Agent: ask before a command that can delete data',
    terms: 'ai agent risky confirm'
  },
  { pane: 'Features', text: 'Model', terms: 'ai ollama model' },
  { pane: 'Features', text: 'Ollama port', terms: 'ai port 11434' },
  {
    pane: 'Features',
    text: "Check a server's security on connect",
    terms: 'audit ssh ciphers terrapin rdp nla'
  },
  { pane: 'Features', text: 'Add hardening tips with sources', terms: 'audit tips hardening' },
  {
    pane: 'Features',
    text: 'Let programs in the terminal set the clipboard',
    terms: 'osc 52 osc52 tmux clipboard'
  },
  {
    pane: 'Features',
    text: 'Stop shells from calling home',
    terms: 'telemetry privacy powershell dotnet'
  },
  { pane: 'Features', text: 'Ignore letter case in bash', terms: 'case insensitive completion cd' },
  { pane: 'Features', text: 'Command timeline', terms: 'history ctrl+shift+y exit code duration' },
  { pane: 'Features', text: 'Show the round trip (latency)', terms: 'ping latency ms' },
  {
    pane: 'Features',
    text: 'Reconnect an SSH session the network dropped',
    terms: 'auto reconnect'
  },
  {
    pane: 'Features',
    text: 'Reverse-shell listener',
    terms: 'listener netcat nc catch shell ctf pentest'
  },
  {
    pane: 'Features',
    text: 'SSH keys (create keys and install them on servers)',
    terms: 'key manager ssh-keygen'
  },
  { pane: 'Features', text: 'X server for X11 forwarding', terms: 'x11 display vcxsrv' },
  {
    pane: 'Features',
    text: 'SSH terminals: rz / sz (ZMODEM) and trz / tsz (trzsz) send and receive files',
    terms: 'zmodem lrzsz trzsz upload download file transfer'
  },
  { pane: 'Features', text: 'SSH agent', terms: 'pageant putty openssh agent forwarding keys' },

  // Security
  {
    pane: 'Security',
    text: 'Lock Fuyplex when it starts and when I am away',
    terms: 'lock screen windows hello idle'
  },
  { pane: 'Security', text: 'Lock after', terms: 'idle timeout minutes' },
  { pane: 'Security', text: 'Master password', terms: 'vault encryption saved passwords' },
  {
    pane: 'Security',
    text: 'Password managers',
    terms: '1password bitwarden keepass keepassxc op bw vault secret reference ssh agent keys'
  },

  // Panes without a Save button
  { pane: 'Shortcuts', text: 'Shortcuts', terms: 'keyboard keybindings hotkeys keys' },
  { pane: 'Snippets', text: 'Snippets', terms: 'commands macros saved commands' },
  { pane: 'Workspaces', text: 'Workspaces', terms: 'layouts saved tabs' },
  { pane: 'SSH keys', text: 'SSH keys', terms: 'ed25519 key generate install public key' },
  { pane: 'Import / Export', text: 'Export', terms: 'backup save copy move pc' },
  { pane: 'Import / Export', text: 'Sync folder', terms: 'sync onedrive dropbox syncthing' },
  {
    pane: 'Import / Export',
    text: 'Import / Export',
    terms: 'putty mobaxterm ssh config csv import'
  },
  { pane: 'Update', text: 'Check for updates', terms: 'update version new release upgrade' },
  {
    pane: 'About',
    text: 'Free and open source',
    terms: 'open source apache licence github source code'
  },
  { pane: 'About', text: 'Error report', terms: 'crash errors support diagnostics' },
  { pane: 'About', text: 'Open keybindings.json', terms: 'keybindings file json' }
]

/** Entries that match every word of the query, best first. */
export function searchSettings(query: string, index = SETTINGS_INDEX): SettingsEntry[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return []
  const scored: Array<{ e: SettingsEntry; score: number }> = []
  for (const e of index) {
    const label = e.text.toLowerCase()
    const hay = `${label} ${e.pane.toLowerCase()} ${e.terms ?? ''}`
    if (!words.every((w) => hay.includes(w))) continue
    // Label words first, then the start of a label word, then extra terms.
    let score = 0
    for (const w of words) {
      if (label.startsWith(w)) score += 4
      else if (new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(label)) score += 3
      else if (label.includes(w)) score += 2
      else score += 1
    }
    scored.push({ e, score })
  }
  return scored.sort((a, b) => b.score - a.score).map((x) => x.e)
}
