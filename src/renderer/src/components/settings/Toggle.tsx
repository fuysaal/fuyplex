import { MANAGED_HINT } from '../../policy'
import RiskBadge from '../RiskBadge'

/** A checkbox row with an explanation under it. */
export function Toggle({
  checked,
  label,
  hint,
  managed = false,
  risk,
  onChange
}: {
  checked: boolean
  label: string
  hint?: string
  /** Fixed by administrator policy: shown, not editable. */
  managed?: boolean
  /** Why this choice lowers security, while it is chosen. */
  risk?: string | null
  onChange(v: boolean): void
}): React.JSX.Element {
  return (
    <>
      <label className={'check' + (managed ? ' managed' : '')}>
        <input
          type="checkbox"
          checked={checked}
          disabled={managed}
          onChange={(e) => onChange(e.target.checked)}
        />
        {label}
        {risk && <RiskBadge why={risk} />}
      </label>
      {managed && <p className="hint feature-hint managed-hint">{MANAGED_HINT}</p>}
      {hint && <p className="hint feature-hint">{hint}</p>}
    </>
  )
}
