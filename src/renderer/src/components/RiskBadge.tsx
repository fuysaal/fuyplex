/**
 * "Lowers security" next to a setting while it is on its risky side. It arrives with a
 * short scale-in and one soft ring; hovering or focusing it says why.
 */
export default function RiskBadge({ why }: { why: string }): React.JSX.Element {
  return (
    <span className="risk-badge" tabIndex={0} role="note" aria-label={`Lowers security: ${why}`}>
      <span className="risk-badge-dot" aria-hidden="true" />
      Lowers security
      <span className="risk-badge-tip" aria-hidden="true">
        {why}
      </span>
    </span>
  )
}
