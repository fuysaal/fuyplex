/** Text for the Group Policy error code, or null for other codes. */
export function policyMessage(code: string): string | null {
  if (code === 'POLICY_BLOCKED') return 'Your administrator does not allow this (Group Policy).'
  return null
}
