import type { Terminal } from '@xterm/xterm'
import { SerializeAddon } from '@xterm/addon-serialize'
import { leafIds, type Snapshot } from '../../../shared/snapshot'
import type { PaneId } from './splitTree'

/** Lines and characters kept per terminal (the store refuses longer texts). */
const MAX_LINES = 1000
const MAX_CHARS = 200_000

/** What a dropped connection offers at the end; it means nothing in the next run. */
// eslint-disable-next-line no-control-regex
const OFFER = /(?:\x1b\[[\d;]*m)*\[fuyplex\] press Enter to connect again[^\n]*$/

const waiting = new Map<PaneId, string>()

/** Text of the last run, waiting for its pane. */
export const restoredText = {
  /** `saved` and `now` are the same layout before and after its panes got new ids. */
  add(saved: Snapshot, now: Snapshot, texts: Record<string, string>): void {
    saved.tabs.forEach((tab, i) => {
      const ids = leafIds(now.tabs[i].root)
      leafIds(tab.root).forEach((old, j) => {
        if (texts[old]) waiting.set(ids[j], texts[old])
      })
    })
  },
  /** Stays here until `done`: React may mount a pane twice. */
  get: (id: PaneId): string => waiting.get(id) ?? '',
  done: (id: PaneId): void => void waiting.delete(id)
}

/** The end of the terminal's history as text with colours, without a full-screen program. */
export function historyText(t: Terminal): string {
  const b = t.buffer.normal
  let end = b.baseY + b.cursorY
  while (end >= 0 && !b.getLine(end)?.translateToString(true)) end--
  if (end < 0) return ''
  const addon = new SerializeAddon()
  t.loadAddon(addon)
  try {
    for (let lines = MAX_LINES; lines >= 1; lines = Math.floor(lines / 2)) {
      let start = Math.max(0, end - lines + 1)
      // Not from the middle of a wrapped line.
      while (start < end && b.getLine(start)?.isWrapped) start++
      const text = addon.serialize({
        range: { start, end },
        excludeAltBuffer: true,
        excludeModes: true
      })
      if (text.length <= MAX_CHARS) return text.replace(OFFER, '')
    }
    return ''
  } finally {
    addon.dispose()
  }
}
