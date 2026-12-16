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
