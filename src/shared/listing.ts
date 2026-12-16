/**
 * File-list colours: Fuyplex colours the names in `ls -l`, PowerShell's `dir` /
 * Get-ChildItem and cmd's `dir` itself, so listings have macOS-style colours in
 * every terminal and on every server without anything being changed there.
 * Pure: the parser for the renderer and the tests.
 */
import { HIGHLIGHT_COLORS, type HighlightColor } from './features'

export const LISTING_KINDS = ['dir', 'link', 'exec', 'special'] as const
export type ListingKind = (typeof LISTING_KINDS)[number]

export const LISTING_LABELS: Record<ListingKind, string> = {
  dir: 'Folders',
  link: 'Links',
  exec: 'Programs and scripts',
  special: 'Devices, sockets, pipes'
}

/** macOS `ls -G` colours: folders blue, links magenta, executables red. */
export const DEFAULT_LISTING_COLORS: Record<ListingKind, HighlightColor> = {
  dir: 'blue',
  link: 'magenta',
  exec: 'red',
  special: 'yellow'
}

/** A stored colour set: every kind, each one of the highlight colours. */
export function isListingColors(v: unknown): v is Record<ListingKind, HighlightColor> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false
  const r = v as Record<string, unknown>
  return (
    Object.keys(r).length === LISTING_KINDS.length &&
    LISTING_KINDS.every((k) => HIGHLIGHT_COLORS.includes(r[k] as HighlightColor))
  )
}

export interface ListingMatch {
  /** Start and end (exclusive) of the name in the line. */
  start: number
  end: number
  kind: ListingKind
}

/** Windows file types that run when named. */
const WIN_EXEC = /\.(exe|bat|cmd|com|ps1|msi|vbs|psm1|cpl|scr)$/i

// `ls -l`: type and permissions, links, owner, group, size, date, then the name.
// The date is "Dec  7 17:20", "7 Ara 2025" (other languages) or ISO from --time-style.
const UNIX_LONG =
  /^([-dlcbps])([-rwxsStT]{9})[.@+]?\s+\d+\s+\S+(?:\s+\S+)?\s+(?:\d[\d,.]*[KMGTPEkmgtpe]?|\d+,\s*\d+)\s+(?:\S+\s+\d{1,2}|\d{1,2}\.?\s+\S+)\s+(?:\d{1,2}:\d{2}|\d{4})\s(.+)$/
const UNIX_LONG_ISO =
  /^([-dlcbps])([-rwxsStT]{9})[.@+]?\s+\d+\s+\S+(?:\s+\S+)?\s+(?:\d[\d,.]*[KMGTPEkmgtpe]?|\d+,\s*\d+)\s+\d{4}-\d{2}-\d{2}(?:\s+\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:\s+[+-]\d{4})?)?\s(.+)$/

// PowerShell: "d----   12/7/2026   5:20 PM          name" (length column for files).
const PS_ROW =
  /^([-dl])[-a-z]{4,5}\s+\d{1,4}[./-]\d{1,2}[./-]\d{1,4}\s+\d{1,2}[:.]\d{2}(?:\s*[AaPp][Mm])?\s+(?:\d+\s+)?(\S.*?)\s*$/

// cmd: "12/07/2026  05:20 PM    <DIR>          name" or a size in the same column.
const CMD_ROW =
  /^\d{1,4}[./-]\d{1,2}[./-]\d{1,4}\s+\d{1,2}[:.]\d{2}(?:\s*[AaPp][Mm])?\s+(<DIR>|<JUNCTION>|<SYMLINKD?>|[\d.,\s]*\d)\s+(\S.*?)\s*$/

function unixKind(type: string, perms: string): ListingKind | null {
  if (type === 'd') return 'dir'
  if (type === 'l') return 'link'
  if (type !== '-') return 'special'
  // Executable by anyone: x, s or t (lower case means the x bit is set).
  return /[xst]/.test(perms[2] + perms[5] + perms[8]) ? 'exec' : null
}

/** The name to colour in one line of a file listing, or null when the line is not one. */
export function listingMatch(line: string): ListingMatch | null {
  if (line.length < 12 || line.length > 2000) return null
  const u = UNIX_LONG.exec(line) ?? UNIX_LONG_ISO.exec(line)
  if (u) {
    const kind = unixKind(u[1], u[2])
    if (!kind) return null
    let name = u[3]
    // A link is "name -> target": only the name is coloured.
    if (u[1] === 'l') name = name.split(' -> ')[0]
    const start = line.length - u[3].length
    return { start, end: start + name.length, kind }
  }
  const p = PS_ROW.exec(line)
  if (p) {
    const name = p[2]
    const kind: ListingKind | null =
      p[1] === 'd' ? 'dir' : p[1] === 'l' ? 'link' : WIN_EXEC.test(name) ? 'exec' : null
    if (!kind) return null
    // A PowerShell link shows "name -> target".
    const shown = p[1] === 'l' ? name.split(' -> ')[0] : name
    const start = line.lastIndexOf(name)
    return { start, end: start + shown.length, kind }
  }
  const c = CMD_ROW.exec(line)
  if (c) {
    const tag = c[1]
    const name = c[2].replace(/\s+\[.*\]$/, '')
    const kind: ListingKind | null =
      tag === '<DIR>' ? 'dir' : tag.startsWith('<') ? 'link' : WIN_EXEC.test(name) ? 'exec' : null
    if (!kind) return null
    const start = line.lastIndexOf(c[2])
    return { start, end: start + name.length, kind }
  }
  return null
}
