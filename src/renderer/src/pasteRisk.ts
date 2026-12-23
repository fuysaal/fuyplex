/** Characters that do not show but change what the text says or does. */
const HIDDEN = /[\u061c\u200b\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/g

/** Commands that destroy data or run downloaded code, with what to tell the user. */
const RISKS: ReadonlyArray<readonly [RegExp, string]> = [
  [
    /\brm(?:[^\S\n]+[^\s;|&]+){0,50}?[^\S\n]+-(?:-recursive|-force|[a-z]*[rf])/i,
    'It deletes files without asking.'
  ],
  [/\b(?:mkfs(?:\.\w+)?|wipefs|Format-Volume|Clear-Disk)\b/i, 'It erases a disk.'],
  [/\bformat(?:\.com)?\s+[a-z]:/i, 'It erases a disk.'],
  [/>\s*\/dev\/(?:sd|hd|vd|xvd|nvme|mmcblk|disk)/i, 'It writes over a disk.'],
  [
    /\b(?:ba|z|da)?sh\b\s+(?:-c\s+["']?\$\(|<\()\s*(?:curl|wget)\b/i,
    'It downloads a script and runs it.'
  ],
  [
    /:\s*\(\s*\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/,
    'It starts copies of itself until the machine stops.'
  ],
  [
    /\b(?:chmod|chown)(?:[^\S\n]+[^\s;|&]+){0,20}?[^\S\n]+-\w{0,20}R\w*[^\S\n]+\S+[^\S\n]+\/(?:\s|$)/,
    'It changes the permissions of the whole system.'
  ],
  [/\bdrop\s+(?:database|schema|table)\b/i, 'It deletes a database or a table.'],
  [
    /(?:^|[;&|\n]|\bsudo)[^\S\n]*(?:shutdown|reboot|poweroff|halt|Stop-Computer|Restart-Computer)\b/i,
    'It shuts down or restarts the machine.'
  ]
]

/**
 * The same for commands with two telling parts: the first, the second somewhere after it,
 * and what ends the command. One pattern for both would take seconds on a large paste.
 */
const PAIRS: ReadonlyArray<readonly [RegExp, RegExp, RegExp, string]> = [
  [
    /\b(?:Remove-Item|ri)\b/i,
    /\s-r(?:ec(?:urse)?)?\b/i,
    /[|;\n]/,
    'It deletes files without asking.'
  ],
  [/\b(?:del|erase|rd|rmdir)\b/i, /\s\/[sq]\b/i, /[|&\n]/, 'It deletes files without asking.'],
  [/\bfind\b/i, /\s-delete\b/i, /[|;\n]/, 'It deletes files without asking.'],
  [/\bdd\b/i, /\bof=\/dev\//i, /[|;\n]/, 'It writes over a disk.'],
  [
    /\b(?:curl|wget)\b/i,
    /\|\s*(?:sudo\s+(?:-[^\s|]+\s+)*)?(?:[^\s|]*\/)?(?:ba|z|da|k|fi)?sh\b/i,
    /[;\n]/,
    'It downloads a script and runs it.'
  ],
  [
    /\b(?:iwr|irm|curl|wget|Invoke-WebRequest|Invoke-RestMethod|DownloadString)\b/i,
    /\|\s*(?:iex|Invoke-Expression)\b/i,
    /\n/,
    'It downloads a script and runs it.'
  ],
  [
    /\b(?:iex|Invoke-Expression)\b/i,
    /iwr|irm|DownloadString|Invoke-(?:Web|Rest)/i,
    /\n/,
    'It downloads a script and runs it.'
  ]
]

const hasPair = (text: string, first: RegExp, second: RegExp, end: RegExp): boolean =>
  text.split(end).some((command) => {
    const m = first.exec(command)
    return m !== null && second.test(command.slice(m.index + m[0].length))
  })

/** Why this text deserves a question before it is pasted, else null. */
export function riskyPaste(text: string): string | null {
  if (text.search(HIDDEN) >= 0) return 'It has hidden characters: it may not be what it looks like.'
  const lines = text.replace(/\r\n?/g, '\n')
  const risk = RISKS.find(([re]) => re.test(lines))
  if (risk) return risk[1]
  // A pipe or a backslash at the end of a line goes on in the next one.
  const joined = lines.replace(/\\\n/g, ' ').replace(/\|\s+/g, '| ')
  return PAIRS.find(([first, second, end]) => hasPair(joined, first, second, end))?.[3] ?? null
}

/** The text with its hidden characters written out, for the preview. */
export const showHidden = (text: string): string =>
  text.replace(HIDDEN, (c) => `⟨U+${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}⟩`)
