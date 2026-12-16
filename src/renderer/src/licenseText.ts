/** Text for the policy error code, or null for other codes. */
export function licenseMessage(code: string): string | null {
  if (code === 'LICENSE_REQUIRED') return 'This feature is not available in this build.'
  if (code === 'POLICY_BLOCKED') return 'Your administrator does not allow this (Group Policy).'
  return null
}
