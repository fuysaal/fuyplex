import { MANAGED_HINT, useManaged } from '../../policy'
import { useEffect, useState } from 'react'
import type { ShellInfo } from '../../../../shared/types'
import RiskBadge from '../RiskBadge'
import { riskText, type RiskFields } from './risks'
import type { Draft } from './draft'
import {
  LOG_RETENTIONS,
  MAX_RETENTION_DAYS,
  MIN_RETENTION_DAYS,
  RETENTION_LABELS,
  type LogRetention
} from '../../../../shared/logs'
import { ComboBox } from '../ComboBox'
import { Section } from './Section'
import { onCount } from './summary'

interface Props {
  draft: Draft
  onChange(d: Draft): void
}

/** The risk badge of `k` while the draft is on its risky side. */
function Risky({ k, draft }: { k: keyof RiskFields; draft: Draft }): React.JSX.Element | null {
  const why = riskText(k, draft)
  return why ? <RiskBadge why={why} /> : null
}

export default function GeneralPane({ draft, onChange }: Props): React.JSX.Element {
  const managed = useManaged()
  const [shells, setShells] = useState<ShellInfo[]>([])
  useEffect(() => {
    void window.fuyplex.listShells().then(setShells, () => setShells([]))
  }, [])
  return (
    <div>
      <h2 className="pane-title">General</h2>
      <label>
        Shell
        <ComboBox
          value={draft.shell}
          placeholder="Automatic"
          spellCheck={false}
          options={shells.map((shell) => ({ value: shell.id, label: shell.label }))}
          onChange={(shell) => onChange({ ...draft, shell })}
        />
      </label>
      <p className="hint">
        Leave empty for automatic selection. Detected:{' '}
        {shells.map((shell) => shell.label).join(', ') || 'none'}.
      </p>
      <label>
        Start folder for new terminals
        <input
          className="field"
          value={draft.defaultStartDir}
          placeholder="Home folder (e.g. C:\work)"
          spellCheck={false}
          onChange={(e) => onChange({ ...draft, defaultStartDir: e.target.value })}
        />
      </label>
      <p className="hint">
        A full Windows path, or empty for the home folder. A split still opens in the folder of the
        pane it came from.
      </p>
      <p className="hint">Open a group to see and change its settings.</p>
      <Section
        title="Pasting and safety"
        summary={onCount([draft.pasteWarning, draft.productionGuard])}
        risky={!draft.pasteWarning || !draft.productionGuard}
      >
        <label className="check">
          <input
            type="checkbox"
            checked={draft.pasteWarning}
            onChange={(e) => onChange({ ...draft, pasteWarning: e.target.checked })}
          />
          Ask before pasting text with several lines (each line would run as a command)
          <Risky k="pasteWarning" draft={draft} />
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={draft.productionGuard}
            onChange={(e) => onChange({ ...draft, productionGuard: e.target.checked })}
          />
          PRODUCTION hosts: always ask before a multi-line paste and before every AI agent step
          <Risky k="productionGuard" draft={draft} />
        </label>
      </Section>
      <Section
        title="Copying and links"
        summary={onCount([draft.copyOnSelect, draft.clickableLinks])}
      >
        <label className="check">
          <input
            type="checkbox"
            checked={draft.copyOnSelect}
            onChange={(e) => onChange({ ...draft, copyOnSelect: e.target.checked })}
          />
          Copy text as soon as it is selected
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={draft.clickableLinks}
            onChange={(e) => onChange({ ...draft, clickableLinks: e.target.checked })}
          />
          Ctrl+click opens web addresses and links in the browser (http and https only)
        </label>
      </Section>
      <Section
        title="Notifications"
        summary={onCount([draft.notifications, draft.attentionBadges])}
      >
        <label className="check">
          <input
            type="checkbox"
            checked={draft.notifications}
            onChange={(e) => onChange({ ...draft, notifications: e.target.checked })}
          />
          Desktop notifications from programs (OSC 9 / 777) and the bell while Fuyplex is in the
          background
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={draft.attentionBadges}
            onChange={(e) => onChange({ ...draft, attentionBadges: e.target.checked })}
          />
          Mark a tab when it rings the bell or sends a notification while you are elsewhere
        </label>
      </Section>
      <Section
        title="Session logs"
        summary={draft.sessionLogging ? 'Recording' : 'Off'}
        risky={draft.sessionLogging && !draft.redactLogs}
      >
        <label className="check">
          <input
            type="checkbox"
            checked={draft.sessionLogging}
            disabled={managed('sessionLogging')}
            onChange={(e) => onChange({ ...draft, sessionLogging: e.target.checked })}
          />
          Record every session to a text file (timestamps, colours removed)
        </label>
        {managed('sessionLogging') && <p className="hint managed-hint">{MANAGED_HINT}</p>}
        <label>
          Log folder
          <input
            className="field"
            value={draft.logDir}
            disabled={managed('logDir')}
            placeholder="Documents\Fuyplex logs"
            spellCheck={false}
            onChange={(e) => onChange({ ...draft, logDir: e.target.value })}
          />
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={draft.logChecksums}
            onChange={(e) => onChange({ ...draft, logChecksums: e.target.checked })}
          />
          Seal each finished log with a SHA-256 (the Logs tab shows if it was changed later)
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={draft.castRecording}
            onChange={(e) => onChange({ ...draft, castRecording: e.target.checked })}
          />
          Also record sessions with timing and colours (asciinema .cast, replayable in the Logs tab)
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={draft.redactLogs}
            onChange={(e) => onChange({ ...draft, redactLogs: e.target.checked })}
          />
          Mask secrets (passwords, tokens, keys) in the log file as it is written
          <Risky k="redactLogs" draft={draft} />
        </label>
        <p className="hint feature-hint">
          Pattern based and per line: it catches common secrets, not every one. A key spread over
          several lines is caught only in the exported report.
        </p>
        <label>
          Keep logs for
          <select
            className="field"
            value={draft.logRetention}
            onChange={(e) => {
              const v = e.target.value as LogRetention
              // Deleting every log cannot be undone: ask before it is even selected.
              if (
                v === 'none' &&
                !window.confirm(
                  "Don't keep logs: nothing is recorded, and when you save, every existing Fuyplex log in the log folder is deleted for good. Continue?"
                )
              ) {
                return
              }
              onChange({ ...draft, logRetention: v })
            }}
          >
            {LOG_RETENTIONS.map((r) => (
              <option key={r} value={r}>
                {RETENTION_LABELS[r]}
              </option>
            ))}
          </select>
        </label>
        {draft.logRetention === 'none' && (
          <p className="form-error">
            Saving deletes every existing Fuyplex log in the log folder (logs of open sessions stay
            until they end).
          </p>
        )}
        {draft.logRetention === 'custom' && (
          <label>
            Days to keep
            <input
              className="field"
              type="number"
              min={MIN_RETENTION_DAYS}
              max={MAX_RETENTION_DAYS}
              value={Number.isNaN(draft.logRetentionDays) ? '' : draft.logRetentionDays}
              onChange={(e) => onChange({ ...draft, logRetentionDays: e.target.valueAsNumber })}
            />
          </label>
        )}
        <p className="hint">
          Older logs (by last write) are deleted for good, checked at start-up and every hour. Logs
          of sessions still open are never deleted. Read them in the Logs tab (Ctrl+Shift+J).
        </p>
        <p className="hint">
          Logs stay on this PC. Passwords typed at prompts are not echoed by the server, so they do
          not appear in logs.
        </p>
      </Section>
      <Section
        title="Advanced"
        summary={onCount([
          draft.confirmClose,
          draft.inlineImages,
          draft.gpuAcceleration,
          draft.errorReports
        ])}
      >
        <label className="check">
          <input
            type="checkbox"
            checked={draft.confirmClose}
            onChange={(e) => onChange({ ...draft, confirmClose: e.target.checked })}
          />
          Ask before closing Fuyplex while terminals or connections are open
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={draft.inlineImages}
            onChange={(e) => onChange({ ...draft, inlineImages: e.target.checked })}
          />
          Show images that programs print (Sixel, iTerm2 inline images; new terminals)
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={draft.gpuAcceleration}
            onChange={(e) => onChange({ ...draft, gpuAcceleration: e.target.checked })}
          />
          Draw terminals with the graphics card (turn off if text flickers or looks broken)
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={draft.errorReports}
            onChange={(e) => onChange({ ...draft, errorReports: e.target.checked })}
          />
          Keep a local error report when something goes wrong (never sent; Settings &gt; About)
        </label>
      </Section>
    </div>
  )
}
