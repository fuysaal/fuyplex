import fs from 'node:fs'
import path from 'node:path'

export interface EditorInfo {
  name: string
  path: string
}

/** Linux and macOS editors in their usual places (GUI editors: they open their own window). */
const UNIX_EDITORS: Array<[string, string[]]> = [
  [
    'Visual Studio Code',
    [
      '/usr/bin/code',
      '/snap/bin/code',
      '/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code'
    ]
  ],
  ['Cursor', ['/usr/bin/cursor', '/Applications/Cursor.app/Contents/Resources/app/bin/cursor']],
  [
    'Sublime Text',
    ['/usr/bin/subl', '/Applications/Sublime Text.app/Contents/SharedSupport/bin/subl']
  ],
  ['Text Editor (GNOME)', ['/usr/bin/gnome-text-editor']],
  ['gedit', ['/usr/bin/gedit']],
  ['Kate', ['/usr/bin/kate']],
  ['Mousepad', ['/usr/bin/mousepad']]
]

/** Editors installed in their usual places (no PATH search, no registry). */
export function detectEditors(
  env: Record<string, string | undefined> = process.env,
  platform: NodeJS.Platform = process.platform
): EditorInfo[] {
  if (platform !== 'win32') return pick(UNIX_EDITORS)
  const pf = env.ProgramW6432 ?? env.ProgramFiles ?? 'C:\\Program Files'
  const pf86 = env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)'
  const local = env.LOCALAPPDATA ?? ''
  const sys = env.SystemRoot ?? 'C:\\Windows'
  const candidates: Array<[string, string[]]> = [
    [
      'Visual Studio Code',
      [
        path.join(local, 'Programs', 'Microsoft VS Code', 'Code.exe'),
        path.join(pf, 'Microsoft VS Code', 'Code.exe')
      ]
    ],
    ['Cursor', [path.join(local, 'Programs', 'cursor', 'Cursor.exe')]],
    [
      'Sublime Text',
      [
        path.join(pf, 'Sublime Text', 'sublime_text.exe'),
        path.join(pf, 'Sublime Text 3', 'sublime_text.exe')
      ]
    ],
    [
      'Notepad++',
      [path.join(pf, 'Notepad++', 'notepad++.exe'), path.join(pf86, 'Notepad++', 'notepad++.exe')]
    ],
    ['Notepad', [path.join(sys, 'System32', 'notepad.exe')]]
  ]
  return pick(candidates)
}

function pick(candidates: Array<[string, string[]]>): EditorInfo[] {
  const out: EditorInfo[] = []
  for (const [name, paths] of candidates) {
    const hit = paths.find((p) => {
      try {
        return path.isAbsolute(p) && fs.statSync(p).isFile()
      } catch {
        return false
      }
    })
    if (hit) out.push({ name, path: hit })
  }
  return out
}
