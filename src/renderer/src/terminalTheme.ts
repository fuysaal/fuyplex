import type { ITerminalOptions, ITheme, IWindowsPty } from '@xterm/xterm'
import { TERMINAL_FONT, type Settings } from '../../shared/types'
import { schemeFor } from '../../shared/schemes'

export { TERMINAL_FONT }

const ANSI_KEYS = [
  'black',
  'red',
  'green',
  'yellow',
  'blue',
  'magenta',
  'cyan',
  'white',
  'brightBlack',
  'brightRed',
  'brightGreen',
  'brightYellow',
  'brightBlue',
  'brightMagenta',
  'brightCyan',
  'brightWhite'
] as const

/** xterm theme for a scheme id ('auto' follows the app theme). */
export function xtermTheme(id: string, appTheme: 'dark' | 'light'): ITheme {
  const s = schemeFor(id, appTheme)
  const t: ITheme = {
    background: s.background,
    foreground: s.foreground,
    cursor: s.cursor,
    cursorAccent: s.background,
    selectionBackground: s.selectionBackground
  }
  ANSI_KEYS.forEach((k, i) => (t[k] = s.ansi[i]))
  return t
}

/** macOS Terminal.app ANSI palette on a slightly darker background. */
export const DARK: ITheme = xtermTheme('graphite', 'dark')
/** Light ANSI colours are darkened so yellow, green and white stay readable on white. */
export const LIGHT: ITheme = xtermTheme('paper', 'light')

/**
 * ConPTY hint for local Windows shells. Without it xterm overwrites rows when
 * the pane grows and output above the prompt can be lost.
 */
export function windowsPty(
  kind: 'local' | 'ssh' | 'attach' | 'container',
  build: number | null
): IWindowsPty | undefined {
  // A container tab runs docker.exe / kubectl.exe in a local pseudo console too.
  return (kind === 'local' || kind === 'container') && build !== null
    ? { backend: 'conpty', buildNumber: build }
    : undefined
}

type LookSettings = Pick<
  Settings,
  | 'fontFamily'
  | 'theme'
  | 'scrollback'
  | 'colorScheme'
  | 'cursorStyle'
  | 'cursorBlink'
  | 'lineHeight'
  | 'letterSpacing'
  | 'minimumContrast'
  | 'screenReader'
>

/** Options that follow Settings; applied at creation and again on every change. */
export function lookOptions(settings: LookSettings, fontSize: number): ITerminalOptions {
  return {
    fontFamily: settings.fontFamily,
    fontSize,
    theme: xtermTheme(settings.colorScheme, settings.theme),
    scrollback: settings.scrollback,
    cursorStyle: settings.cursorStyle,
    cursorBlink: settings.cursorBlink,
    lineHeight: settings.lineHeight,
    letterSpacing: settings.letterSpacing,
    minimumContrastRatio: settings.minimumContrast,
    screenReaderMode: settings.screenReader
  }
}

export function terminalOptions(
  settings: LookSettings,
  fontSize: number,
  pty: IWindowsPty | undefined | null
): ITerminalOptions {
  return {
    ...lookOptions(settings, fontSize),
    drawBoldTextInBrightColors: true,
    allowProposedApi: true,
    ...(pty ? { windowsPty: pty } : {})
  }
}
