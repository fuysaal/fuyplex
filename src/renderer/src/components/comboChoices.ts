export interface ComboOption {
  value: string
  /** Shown next to the value in the list; the value goes into the box. */
  label?: string
  /** Listed in place of the value (an id nobody reads). */
  text?: string
}

/**
 * Choices to list. Until the user types, the box's current text is a value, not a
 * query, so every choice shows (a browser <datalist> hides them all instead).
 */
export function comboChoices(options: ComboOption[], text: string, typed: boolean): ComboOption[] {
  const q = text.trim().toLowerCase()
  if (!typed || q === '') return options
  return options.filter(
    (o) =>
      o.value.toLowerCase().includes(q) ||
      (o.text ?? '').toLowerCase().includes(q) ||
      (o.label ?? '').toLowerCase().includes(q)
  )
}

/** The list's height when there is room, and the least room worth opening downwards in. */
const LIST_MAX = 260
const LIST_ENOUGH = 160
/** Between the box and the list; between the list and the window's edge. */
const GAP = 2
const EDGE = 8

/**
 * Where the list goes: below its box, or above it when the room below is short and there
 * is more above. Never past the window's edge: it scrolls instead.
 */
export function comboPlace(
  box: { top: number; bottom: number },
  windowHeight: number
): { top?: number; bottom?: number; maxHeight: number } {
  const below = windowHeight - box.bottom - GAP - EDGE
  const above = box.top - GAP - EDGE
  const fit = (room: number): number => Math.max(0, Math.min(LIST_MAX, room))
  return below >= LIST_ENOUGH || below >= above
    ? { top: box.bottom + GAP, maxHeight: fit(below) }
    : { bottom: windowHeight - box.top + GAP, maxHeight: fit(above) }
}
