import { MAX_SCROLLBACK, MIN_SCROLLBACK, type Settings } from '../../../../shared/types'
import { AUTO_SCHEME, SCHEMES, schemeFor } from '../../../../shared/schemes'
import { ACCENT_PRESETS, accentHex, type AccentPreset } from '../../../../shared/accent'
import type { Draft } from './draft'
import FontPicker from './FontPicker'
import { HIGHLIGHT_COLORS, type HighlightColor } from '../../../../shared/features'
import { DEFAULT_LISTING_COLORS, LISTING_KINDS, LISTING_LABELS } from '../../../../shared/listing'
import { listingHex } from '../../listingColours'
import { FONT_SIZES, listedFont } from '../../../../shared/fonts'
import { ComboBox } from '../ComboBox'
import { Section } from './Section'

const CURSOR_LABELS: Record<Settings['cursorStyle'], string> = {
  block: 'Block cursor',
  bar: 'Bar cursor',
  underline: 'Underline cursor'
}

interface Props {
  draft: Draft
  onChange(d: Draft): void
}

/** Small sample of a scheme: prompt, a listing and the 16 colours. */
function SchemePreview({
  id,
  theme,
  font
}: {
  id: string
  theme: Settings['theme']
  font: string
}): React.JSX.Element {
  const s = schemeFor(id, theme)
  const c = (i: number): React.CSSProperties => ({ color: s.ansi[i] })
  return (
    <div
      className="scheme-preview"
      aria-label="Colour preview"
      style={{ background: s.background, color: s.foreground, fontFamily: font }}
    >
      <div>
        <span style={c(10)}>me@fuyplex</span>:<span style={c(12)}>~/projects</span>$ ls -la
      </div>
      <div>
        drwxr-xr-x <span style={c(12)}>src</span>
      </div>
      <div>
        -rwxr-xr-x <span style={c(9)}>build.sh</span>
      </div>
      <div>-rw-r--r-- README.md</div>
      <div className="swatches">
        {s.ansi.map((col, i) => (
          <span key={i} style={{ background: col }} />
        ))}
      </div>
    </div>
  )
}

/** Settings for the file-list colours (shared/listing.ts), drawn in the chosen scheme. */
function ListingColours({ draft, onChange }: Props): React.JSX.Element {
  const scheme = schemeFor(draft.colorScheme, draft.theme)
  const hex = (c: HighlightColor): string => listingHex(c, draft.colorScheme, draft.theme)
  return (
    <fieldset className="listing-colours">
      <label className="check">
        <input
          type="checkbox"
          checked={draft.listingColors}
          onChange={(e) => onChange({ ...draft, listingColors: e.target.checked })}
        />
        Colour file lists (ls -l, dir) in every terminal
      </label>
      <p className="hint">
        Fuyplex colours the names itself, macOS style, so lists from PowerShell, Command Prompt and
        any server are coloured without changing anything there. Colours a program sets itself are
        kept.
      </p>
      {draft.listingColors && (
        <div className="listing-grid" style={{ background: scheme.background }}>
          {LISTING_KINDS.map((k) => (
            <label key={k} className="listing-row">
              <span className="listing-name" style={{ color: hex(draft.listingPalette[k]) }}>
                {LISTING_LABELS[k]}
              </span>
              <select
                className="field"
                aria-label={`Colour of ${LISTING_LABELS[k].toLowerCase()}`}
                value={draft.listingPalette[k]}
                onChange={(e) =>
                  onChange({
                    ...draft,
                    listingPalette: {
                      ...draft.listingPalette,
                      [k]: e.target.value as HighlightColor
                    }
                  })
                }
              >
                {HIGHLIGHT_COLORS.map((c) => (
                  <option key={c} value={c}>
                    {c[0].toUpperCase() + c.slice(1)}
                  </option>
                ))}
              </select>
            </label>
          ))}
          <button
            type="button"
            className="link listing-reset"
            onClick={() => onChange({ ...draft, listingPalette: DEFAULT_LISTING_COLORS })}
          >
            macOS colours
          </button>
        </div>
      )}
    </fieldset>
  )
}

export default function AppearancePane({ draft, onChange }: Props): React.JSX.Element {
  return (
    <div>
      <h2 className="pane-title">Appearance</h2>
      <label>
        Theme
        <select
          className="field"
          value={draft.theme}
          onChange={(e) => onChange({ ...draft, theme: e.target.value as Settings['theme'] })}
        >
          <option value="dark">Dark</option>
          <option value="light">Light</option>
        </select>
      </label>
      <div className="accent-field">
        <span id="accent-label">Accent colour</span>
        <div className="accent-swatches" role="radiogroup" aria-labelledby="accent-label">
          {(Object.keys(ACCENT_PRESETS) as AccentPreset[]).map((k) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={draft.accent === k}
              aria-label={ACCENT_PRESETS[k].label}
              title={ACCENT_PRESETS[k].label}
              className={'accent-swatch' + (draft.accent === k ? ' selected' : '')}
              style={{ background: ACCENT_PRESETS[k].hex }}
              onClick={() => onChange({ ...draft, accent: k })}
            />
          ))}
          <label
            className={
              'accent-swatch accent-custom' + (draft.accent.startsWith('#') ? ' selected' : '')
            }
            title="Custom colour"
            style={draft.accent.startsWith('#') ? { background: draft.accent } : undefined}
          >
            <input
              type="color"
              aria-label="Custom accent colour"
              value={accentHex(draft.accent)}
              onChange={(e) => onChange({ ...draft, accent: e.target.value })}
            />
          </label>
        </div>
        <span className="hint">
          Buttons, focus and selection. Shades are adjusted so text stays readable.
        </span>
      </div>
      <label>
        Terminal colours
        <select
          className="field"
          value={draft.colorScheme}
          onChange={(e) => onChange({ ...draft, colorScheme: e.target.value })}
        >
          <option value={AUTO_SCHEME}>Automatic (matches light or dark)</option>
          {SCHEMES.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
      </label>
      <SchemePreview id={draft.colorScheme} theme={draft.theme} font={draft.font} />
      <Section
        title="Font"
        summary={`${listedFont(draft.font)?.family ?? 'Custom'} · ${draft.size}`}
      >
        <FontPicker
          label="Font"
          value={draft.font}
          onChange={(font) => onChange({ ...draft, font })}
        />
        <label>
          Font size
          <ComboBox
            type="number"
            min={8}
            max={32}
            value={draft.size}
            options={FONT_SIZES.map((n) => ({ value: String(n) }))}
            onChange={(size) => onChange({ ...draft, size })}
          />
        </label>
      </Section>
      <Section title="Cursor, spacing and readability" summary={CURSOR_LABELS[draft.cursorStyle]}>
        <div className="row">
          <label>
            Cursor
            <select
              className="field"
              value={draft.cursorStyle}
              onChange={(e) =>
                onChange({ ...draft, cursorStyle: e.target.value as Settings['cursorStyle'] })
              }
            >
              <option value="block">Block</option>
              <option value="bar">Bar</option>
              <option value="underline">Underline</option>
            </select>
          </label>
          <label className="check inline-check">
            <input
              type="checkbox"
              checked={draft.cursorBlink}
              onChange={(e) => onChange({ ...draft, cursorBlink: e.target.checked })}
            />
            Blinking cursor
          </label>
        </div>
        <div className="row">
          <label>
            Line height
            <input
              className="field"
              type="number"
              min={1}
              max={2}
              step={0.05}
              value={draft.lineHeight}
              onChange={(e) => onChange({ ...draft, lineHeight: e.target.value })}
            />
          </label>
          <label>
            Letter spacing (px)
            <input
              className="field"
              type="number"
              min={-2}
              max={8}
              step={1}
              value={draft.letterSpacing}
              onChange={(e) => onChange({ ...draft, letterSpacing: e.target.value })}
            />
          </label>
          <label>
            Text contrast
            <select
              className="field"
              value={draft.minimumContrast}
              onChange={(e) => onChange({ ...draft, minimumContrast: Number(e.target.value) })}
            >
              <option value={1}>As the program sent it</option>
              <option value={3}>At least 3:1</option>
              <option value={4.5}>At least 4.5:1 (easier to read)</option>
              <option value={7}>At least 7:1 (highest)</option>
            </select>
          </label>
        </div>
        <label className="check">
          <input
            type="checkbox"
            checked={draft.screenReader}
            onChange={(e) => onChange({ ...draft, screenReader: e.target.checked })}
          />
          Screen reader support (reads terminal output aloud; slower with a lot of output)
        </label>
      </Section>
      <Section title="File list colours">
        <ListingColours draft={draft} onChange={onChange} />
      </Section>
      <Section title="Window and memory">
        <label className="check">
          <input
            type="checkbox"
            checked={draft.titleSearchBox}
            onChange={(e) => onChange({ ...draft, titleSearchBox: e.target.checked })}
          />
          Show a search box in the title bar
        </label>
        <p className="hint">
          Ctrl+K opens the command palette in the middle of the window either way.
        </p>
        <label>
          Scrollback (lines kept per terminal)
          <input
            className="field"
            type="number"
            min={MIN_SCROLLBACK}
            max={MAX_SCROLLBACK}
            step={1000}
            value={draft.scrollback}
            onChange={(e) => onChange({ ...draft, scrollback: e.target.value })}
          />
        </label>
        <p className="hint">
          Each 100,000 lines can use up to about 140 MB of memory per terminal. Session logs keep
          everything anyway.
        </p>
      </Section>
      <p className="hint">Changes apply to open terminals as soon as you save.</p>
    </div>
  )
}
