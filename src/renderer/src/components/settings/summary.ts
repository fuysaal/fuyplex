/** "On", "Off" or "2 of 3 on" for a set of switches. */
export function onCount(values: boolean[]): string {
  const on = values.filter(Boolean).length
  if (values.length === 1) return on ? 'On' : 'Off'
  if (on === 0) return 'All off'
  if (on === values.length) return 'All on'
  return `${on} of ${values.length} on`
}
