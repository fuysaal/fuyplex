/**
 * What Shift+Enter sends: a new line in the text being edited, without running it.
 * null = the program cannot be told apart from Enter, so a plain Enter is sent.
 */
export function softNewline(o: {
  /** The program asked for bracketed paste (?2004h). */
  bracketedPaste: boolean
  /** A local shell behind the Windows pseudo console. */
  conpty: boolean
}): string | null {
  // A pasted line break is text in bash, zsh, fish, vim and AI command lines.
  if (o.bracketedPaste) return '\x1b[200~\r\x1b[201~'
  // The console turns this record into a real Shift+Enter key press (PSReadLine: AddLine).
  if (o.conpty) return '\x1b[13;28;13;1;16;1_'
  return null
}
