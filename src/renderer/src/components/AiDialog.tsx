import { useEffect, useRef, useState } from 'react'
import Dialog from './Dialog'
import AgentPanel, { type AgentPane } from './AgentPanel'
import { licenseMessage } from '../licenseText'
import { extractCommand, type AiMode } from '../../../shared/ai'

interface Props {
  active: boolean
  /** Terminal selection when the dialog opened ('' when none). */
  selection: string
  /** Shell of the focused terminal, for the model. */
  shell: string
  onClose(): void
  /** Types the command into the focused terminal (no Enter). */
  onInsert(command: string): void
  /** The focused terminal for agent steps (runs only what the person approves). */
  pane(): AgentPane | null
  /** The focused terminal is a production host: every agent step asks first. */
  production: boolean
  /** Ask before a risky agent command (Settings > Features). */
  confirmRisky: boolean
}

const ERRORS: Record<string, string> = {
  AI_NOT_RUNNING: 'Ollama is not running on this PC. Start it (ollama serve) and try again.',
  AI_NO_MODEL: 'No model is installed. Run: ollama pull qwen2.5-coder:7b',
  AI_TIMEOUT: 'The model took too long to answer.',
  AI_DISABLED: 'Turn on the local AI in Settings > Features.'
}

/** Local AI: a command from plain words, or an explanation of terminal text. */
export default function AiDialog({
  active,
  selection,
  shell,
  onClose,
  onInsert,
  pane,
  production,
  confirmRisky
}: Props): React.JSX.Element {
  const [mode, setMode] = useState<AiMode>(selection ? 'explain' : 'command')
  const [text, setText] = useState(selection)
  const [busy, setBusy] = useState(false)
  const [answer, setAnswer] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (active) box.current?.focus()
  }, [active])

  const run = (): void => {
    if (!text.trim() || busy) return
    setBusy(true)
    setError(null)
    setAnswer(null)
    window.fuyplex.aiAsk({ mode, text, shell }).then(
      (r) => {
        setBusy(false)
        setAnswer(mode === 'command' ? extractCommand(r) : r)
      },
      (e: unknown) => {
        setBusy(false)
        const code = e instanceof Error ? e.message : ''
        setError(ERRORS[code] ?? licenseMessage(code) ?? 'The local AI did not answer.')
      }
    )
  }

  return (
    <Dialog active={active} label="Local AI" className="ai-dialog" onEscape={onClose}>
      <h2 className="pane-title">Local AI</h2>
      <p className="hint">
        Runs on this PC with Ollama (127.0.0.1). Nothing is sent to the internet. For {shell}.
      </p>
      <div className="segmented" role="radiogroup" aria-label="What to do">
        <button
          type="button"
          role="radio"
          aria-checked={mode === 'command'}
          className={mode === 'command' ? 'on' : ''}
          onClick={() => setMode('command')}
        >
          Suggest a command
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={mode === 'explain'}
          className={mode === 'explain' ? 'on' : ''}
          onClick={() => setMode('explain')}
        >
          Explain text
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={mode === 'agent'}
          className={mode === 'agent' ? 'on' : ''}
          onClick={() => setMode('agent')}
        >
          Agent (step by step)
        </button>
      </div>
      {mode === 'agent' ? (
        <AgentPanel shell={shell} production={production} confirmRisky={confirmRisky} pane={pane} />
      ) : (
        <>
          <textarea
            ref={box}
            className="field ai-input"
            aria-label={mode === 'command' ? 'What should the command do' : 'Text to explain'}
            placeholder={
              mode === 'command'
                ? 'e.g. show which process listens on port 8080'
                : 'Paste an error or a command'
            }
            rows={4}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || !e.shiftKey) && mode === 'command') {
                e.preventDefault()
                run()
              }
            }}
          />
          <div className="dialog-actions">
            <button type="button" className="primary" disabled={busy || !text.trim()} onClick={run}>
              {busy ? 'Thinking…' : mode === 'command' ? 'Suggest' : 'Explain'}
            </button>
          </div>
          {busy && (
            <p className="hint" role="status">
              The first answer loads the model into memory and can take a minute; later ones take
              seconds.
            </p>
          )}
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          {answer !== null && mode === 'command' && (
            <div className="ai-answer" aria-label="Suggested command">
              <code className="ai-command">{answer || '(no command)'}</code>
              <p className="hint">
                Check it before you run it. Insert types it without pressing Enter.
              </p>
              <div className="dialog-actions">
                <button type="button" onClick={() => void navigator.clipboard.writeText(answer)}>
                  Copy
                </button>
                <button
                  type="button"
                  className="primary"
                  disabled={!answer}
                  onClick={() => {
                    onInsert(answer)
                    onClose()
                  }}
                >
                  Insert into terminal
                </button>
              </div>
            </div>
          )}
          {answer !== null && mode === 'explain' && (
            <pre className="ai-explain" aria-label="Explanation">
              {answer}
            </pre>
          )}
        </>
      )}
    </Dialog>
  )
}
