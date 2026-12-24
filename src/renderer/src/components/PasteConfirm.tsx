import { useEffect, useState } from 'react'
import Dialog from './Dialog'
import { focusActiveTerminal, setModalOpen } from '../modal'
import type { PendingPaste } from '../pasteAsk'
import { showHidden } from '../pasteRisk'

/** Lines shown in the preview; the rest is summarised. */
const PREVIEW_LINES = 8
/** Matches the closing animation in theme.css (.paste-confirm.closing). */
const CLOSE_MS = 140

/**
 * Multi-line or risky paste confirmation, styled like a Windows 10 dialog: icon, message,
 * a numbered preview, and a footer band with the buttons. Enter pastes, Esc cancels.
 * On a production host Cancel has the focus and the warning cannot be muted; a risky paste
 * always asks too, so it does not offer to turn the question off.
 */
export default function PasteConfirm({
  request,
  onMute
}: {
  request: PendingPaste
  /** "Do not ask again" was confirmed: turn the setting off. */
  onMute(): void
}): React.JSX.Element {
  const [dontAsk, setDontAsk] = useState(false)
  const [closing, setClosing] = useState(false)

  useEffect(() => {
    setModalOpen(true)
    return () => setModalOpen(false)
  }, [])

  const finish = (ok: boolean): void => {
    if (closing) return
    setClosing(true)
    window.setTimeout(() => {
      if (ok && dontAsk) onMute()
      request.answer({ ok, dontAsk: ok && dontAsk })
      focusActiveTerminal()
    }, CLOSE_MS)
  }

  const all = showHidden(request.text)
    .replace(/\r\n|\r/g, '\n')
    .replace(/\n$/, '')
    .split('\n')
  const shown = all.slice(0, PREVIEW_LINES)
  const more = all.length - shown.length
  const { lines, production, risk } = request

  return (
    <Dialog
      active
      label="Paste confirmation"
      onEscape={() => finish(false)}
      className={'paste-confirm' + (production ? ' prod' : '') + (closing ? ' closing' : '')}
    >
      <div className="paste-body">
        <div className="paste-icon" aria-hidden>
          <svg viewBox="0 0 32 32" width="32" height="32">
            <path d="M16 3 30 28H2Z" className="paste-icon-shape" />
            <rect x="14.75" y="11" width="2.5" height="9" rx="1.25" fill="#fff" />
            <circle cx="16" cy="23.6" r="1.5" fill="#fff" />
          </svg>
        </div>
        <div className="paste-main">
          {production && <span className="paste-badge">PRODUCTION</span>}
          <h2 className="paste-title">
            {lines === 0 ? 'Paste this command?' : `Paste ${lines} line${lines === 1 ? '' : 's'}?`}
          </h2>
          {risk && <p className="paste-text paste-risk">{risk}</p>}
          <p className="paste-text">
            {lines === 0 ? 'It runs when you press Enter.' : 'Each line break runs a command.'}
            {request.broadcast && ' It goes to every pane of this tab.'}
          </p>
          <ol className="paste-preview" aria-label="Text to paste">
            {shown.map((l, i) => (
              <li key={i}>{l || ' '}</li>
            ))}
          </ol>
          {more > 0 && (
            <p className="paste-more">
              … and {more} more line{more === 1 ? '' : 's'}
            </p>
          )}
        </div>
      </div>
      <div className="paste-footer">
        {production ? (
          <span className="paste-note">Production hosts always ask.</span>
        ) : lines === 0 || risk ? (
          <span />
        ) : (
          <label className="check paste-mute">
            <input
              type="checkbox"
              checked={dontAsk}
              onChange={(e) => setDontAsk(e.target.checked)}
            />
            Do not ask again
          </label>
        )}
        <div className="paste-buttons">
          <button
            className="primary"
            data-autofocus={production ? undefined : true}
            onClick={() => finish(true)}
          >
            Paste
          </button>
          <button data-autofocus={production ? true : undefined} onClick={() => finish(false)}>
            Cancel
          </button>
        </div>
      </div>
    </Dialog>
  )
}
