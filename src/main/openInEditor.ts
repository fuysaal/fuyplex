import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { shell } from 'electron'
import { isRunnable } from './sftp/remoteEdit'
import { isEditorPath } from '../shared/features'
import { detectEditors } from './editors'

/**
 * Opens a downloaded remote file for editing: in the chosen editor (started
 * directly, no shell, so the server-chosen file name cannot inject commands),
 * else with the Windows default, except for types that would run: those open as
 * text in Notepad.
 */
export async function openInEditor(file: string, editor: string): Promise<void> {
  // Types that would run open as text: Notepad on Windows, the first GUI editor elsewhere.
  const notepad =
    process.platform === 'win32'
      ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'notepad.exe')
      : (detectEditors()[0]?.path ?? null)
  const exe =
    editor && isEditorPath(editor) && fs.existsSync(editor)
      ? editor
      : isRunnable(file)
        ? notepad
        : null
  // No editor for a runnable file: refuse rather than let the system run it.
  if (!exe && isRunnable(file)) throw new Error('OPEN_FAILED')
  if (exe) {
    await new Promise<void>((resolve, reject) => {
      const ch = spawn(exe, [file], { detached: true, stdio: 'ignore', windowsHide: false })
      ch.once('error', () => reject(new Error('OPEN_FAILED')))
      ch.once('spawn', () => {
        ch.unref()
        resolve()
      })
    })
    return
  }
  if ((await shell.openPath(file)) !== '') throw new Error('OPEN_FAILED')
}
