/** Process-wide "a modal overlay is open" flag; terminals and global chords consult it. */
let open = false
/** Fuyplex is locked: like a modal, global chords and terminals stay quiet. */
let locked = false
export const setLocked = (v: boolean): void => {
  locked = v
}

export const isModalOpen = (): boolean => open || locked
export const setModalOpen = (v: boolean): void => {
  open = v
}

/** Put keyboard focus back on the focused terminal of the active tab. */
export function focusActiveTerminal(): void {
  const q = (s: string): HTMLElement | null => document.querySelector<HTMLElement>(s)
  const el =
    q('.tab-pane.active .pane.focused .terminal-host:not(.covered) .xterm-helper-textarea') ??
    q('.tab-pane.active .terminal-host:not(.covered) .xterm-helper-textarea')
  el?.focus()
}

/** True while the Shortcuts recorder owns the keyboard; global chords and Esc-to-close stay quiet. */
let recording = false
export const isRecording = (): boolean => recording
export const setRecording = (v: boolean): void => {
  recording = v
}
