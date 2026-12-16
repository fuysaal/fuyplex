import {
  MAX_PROMPT_TEMPLATE,
  PROMPT_LABELS,
  PROMPT_STYLES,
  promptParts,
  type Part,
  type PromptStyle
} from '../../../../shared/prompt'
import type { Draft } from './draft'

interface Props {
  draft: Draft
  onChange(d: Draft): void
}

const SAMPLE = {
  user: 'you',
  host: 'pc',
  cwd: '~\\projects\\demo',
  dir: 'demo',
  time: '14:05:09'
}

const COLOUR_CLASS: Record<string, string> = {
  user: 'pp-name',
  host: 'pp-name',
  cwd: 'pp-dir',
  dir: 'pp-dir',
  time: 'pp-time'
}

/** The prompt as the terminal would draw it, with the same colours. */
function Preview({ parts, colors }: { parts: Part[]; colors: boolean }): React.JSX.Element {
  return (
    <pre className="prompt-preview" aria-label="Prompt preview">
      {parts.map((p, i) =>
        'text' in p ? (
          <span key={i}>{p.text}</span>
        ) : p.token === 'nl' ? (
          '\n'
        ) : (
          <span key={i} className={colors ? COLOUR_CLASS[p.token] : undefined}>
            {SAMPLE[p.token]}
          </span>
        )
      )}
      <span className="pp-cursor"> </span>
    </pre>
  )
}

export default function PromptPane({ draft, onChange }: Props): React.JSX.Element {
  const parts = promptParts(draft)
  return (
    <div>
      <h2 className="pane-title">Prompt</h2>
      <label>
        Style
        <select
          className="field"
          value={draft.promptStyle}
          onChange={(e) => onChange({ ...draft, promptStyle: e.target.value as PromptStyle })}
        >
          {PROMPT_STYLES.map((s) => (
            <option key={s} value={s}>
              {PROMPT_LABELS[s]}
            </option>
          ))}
        </select>
      </label>
      {draft.promptStyle === 'custom' && (
        <>
          <label>
            Template
            <input
              className="field mono"
              value={draft.promptTemplate}
              maxLength={MAX_PROMPT_TEMPLATE}
              spellCheck={false}
              onChange={(e) => onChange({ ...draft, promptTemplate: e.target.value })}
            />
          </label>
          <p className="hint">
            <code>{'{user}'}</code> user name, <code>{'{host}'}</code> computer name,{' '}
            <code>{'{cwd}'}</code> full folder, <code>{'{dir}'}</code> last folder,{' '}
            <code>{'{time}'}</code> time, <code>{'{nl}'}</code> new line. Everything else is shown
            as typed.
          </p>
        </>
      )}
      {draft.promptStyle !== 'shell' && (
        <label className="check">
          <input
            type="checkbox"
            checked={draft.promptColors}
            onChange={(e) => onChange({ ...draft, promptColors: e.target.checked })}
          />
          Colours (name green, folder blue)
        </label>
      )}
      {parts && (
        <>
          <h3 className="pane-subtitle">Preview</h3>
          <Preview parts={parts} colors={draft.promptColors} />
        </>
      )}
      <p className="hint">
        Applies to new PowerShell, Command Prompt, Git Bash and WSL terminals. SSH sessions keep the
        server&apos;s prompt. Command Prompt has no &quot;last folder&quot;, so it shows the full
        folder there.
      </p>
    </div>
  )
}
