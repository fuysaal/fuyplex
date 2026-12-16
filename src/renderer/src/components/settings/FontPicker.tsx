import { useState } from 'react'
import { TERMINAL_FONTS, fontStack, listedFont } from '../../../../shared/fonts'

interface Props {
  label: string
  value: string
  onChange(stack: string): void
}

const SAMPLE = 'ls -la  0O Il1 {} => ğşı'

/**
 * Terminal font: a card per bundled font, each drawn in its own face, and "Custom"
 * for any installed font or stack typed by hand.
 */
export default function FontPicker({ label, value, onChange }: Props): React.JSX.Element {
  const listed = listedFont(value)
  const [custom, setCustom] = useState(listed === null)
  const showCustom = custom || listed === null
  return (
    <div className="font-field">
      <span id="font-label">{label}</span>
      <div className="font-cards" role="radiogroup" aria-labelledby="font-label">
        {TERMINAL_FONTS.map((f) => {
          const on = !showCustom && listed?.family === f.family
          return (
            <button
              key={f.family}
              type="button"
              role="radio"
              aria-checked={on}
              className={'font-card' + (on ? ' selected' : '')}
              title={f.about}
              onClick={() => {
                setCustom(false)
                onChange(fontStack(f.family))
              }}
            >
              <span className="font-card-name">{f.family}</span>
              <span className="font-card-sample" style={{ fontFamily: fontStack(f.family) }}>
                {SAMPLE}
              </span>
            </button>
          )
        })}
        <button
          type="button"
          role="radio"
          aria-checked={showCustom}
          className={'font-card font-card-custom' + (showCustom ? ' selected' : '')}
          onClick={() => setCustom(true)}
        >
          <span className="font-card-name">Custom…</span>
          <span className="font-card-sample">Any font installed on this PC</span>
        </button>
      </div>
      {showCustom ? (
        <label>
          Font family (CSS list)
          <input
            className="field"
            value={value}
            spellCheck={false}
            placeholder="'My Font', monospace"
            onChange={(e) => onChange(e.target.value)}
          />
        </label>
      ) : (
        <span className="hint">{listed?.about}</span>
      )}
    </div>
  )
}
