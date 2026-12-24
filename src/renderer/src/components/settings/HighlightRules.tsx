import {
  DEFAULT_HIGHLIGHTS,
  HIGHLIGHT_COLORS,
  HIGHLIGHT_HEX,
  MAX_HIGHLIGHT_RULES,
  MAX_PATTERN,
  isHighlightRule,
  type HighlightColor,
  type HighlightRule
} from '../../../../shared/features'

function RuleRow({
  rule,
  onChange,
  onRemove
}: {
  rule: HighlightRule
  onChange(r: HighlightRule): void
  onRemove(): void
}): React.JSX.Element {
  const bad = !isHighlightRule(rule)
  return (
    <div className={'rule-row' + (bad ? ' invalid' : '')}>
      <input
        className="field mono"
        aria-label="Pattern"
        value={rule.pattern}
        maxLength={MAX_PATTERN}
        spellCheck={false}
        style={{ color: HIGHLIGHT_HEX[rule.color] }}
        onChange={(e) => onChange({ ...rule, pattern: e.target.value })}
      />
      <label className="check" title="Regular expression (else plain text)">
        <input
          type="checkbox"
          checked={rule.regex}
          onChange={(e) => onChange({ ...rule, regex: e.target.checked })}
        />
        Regex
      </label>
      <select
        className="field"
        aria-label="Colour"
        value={rule.color}
        onChange={(e) => onChange({ ...rule, color: e.target.value as HighlightColor })}
      >
        {HIGHLIGHT_COLORS.map((c) => (
          <option key={c} value={c}>
            {c}
          </option>
        ))}
      </select>
      <label
        className="check"
        title="Notify when a line matches while Fuyplex is in the background"
      >
        <input
          type="checkbox"
          checked={rule.notify}
          onChange={(e) => onChange({ ...rule, notify: e.target.checked })}
        />
        Notify
      </label>
      <button aria-label="Remove rule" onClick={onRemove}>
        ✕
      </button>
    </div>
  )
}

/** The words and patterns painted in terminal output, one row each. */
export function HighlightRules({
  rules,
  onChange
}: {
  rules: HighlightRule[]
  onChange(r: HighlightRule[]): void
}): React.JSX.Element {
  return (
    <div className="rules">
      {rules.map((r, i) => (
        <RuleRow
          key={i}
          rule={r}
          onChange={(n) => onChange(rules.map((x, j) => (j === i ? n : x)))}
          onRemove={() => onChange(rules.filter((_, j) => j !== i))}
        />
      ))}
      <div className="rules-actions">
        <button
          disabled={rules.length >= MAX_HIGHLIGHT_RULES}
          onClick={() =>
            onChange([
              ...rules,
              { pattern: 'keyword', regex: false, color: 'magenta', notify: false }
            ])
          }
        >
          Add rule
        </button>
        <button onClick={() => onChange(DEFAULT_HIGHLIGHTS)}>Reset to defaults</button>
      </div>
    </div>
  )
}
