import { MANAGED_HINT, useManaged } from '../../policy'
import { useEffect, useState } from 'react'
import type { ShellInfo } from '../../../../shared/types'
import RiskBadge from '../RiskBadge'
import { riskText, type RiskFields } from './risks'
import type { Draft } from './draft'
import { MAX_NOTIFY_SECONDS, MIN_NOTIFY_SECONDS } from '../../../../shared/features'
import {
  LOG_RETENTIONS,
  MAX_RETENTION_DAYS,
  MIN_RETENTION_DAYS,
  RETENTION_LABELS,
  type LogRetention
} from '../../../../shared/logs'
import { ComboBox } from '../ComboBox'
import { HighlightRules } from './HighlightRules'
import { Section } from './Section'
import { Toggle } from './Toggle'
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
  const set = <K extends keyof Draft>(k: K, v: Draft[K]): void => onChange({ ...draft, [k]: v })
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
      <Section title="When Fuyplex starts">
        <Toggle
          checked={draft.restoreSession}
          label="Restore tabs, splits, connections and folders on start"
          hint="SSH tabs reconnect (asking for passwords that are not saved)."
          onChange={(v) => set('restoreSession', v)}
        />
        {draft.restoreSession && (
          <Toggle
            checked={draft.restoreHistory}
            label="Bring back what the terminals showed"
            hint="The last 1000 lines per terminal, stored encrypted on this computer. Off deletes them."
            onChange={(v) => set('restoreHistory', v)}
          />
        )}
      </Section>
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
          Ask before pasting text with several lines (each would run as a command) or a risky
          command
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
        title="Opening hosts"
        summary={draft.hostOpenIn === 'tab' ? 'New tab' : 'In the current tab'}
      >
        <label>
          Open a host in
          <select
            className="field"
            value={draft.hostOpenIn}
            onChange={(e) =>
              onChange({ ...draft, hostOpenIn: e.target.value === 'split' ? 'split' : 'tab' })
            }
          >
            <option value="tab">A new tab</option>
            <option value="split">The current tab, as a new pane</option>
          </select>
        </label>
        <p className="hint">
          For the quick connect window, the hosts sidebar and host shortcuts. Hold Ctrl (Ctrl+Enter,
          Ctrl+double-click) to do the other one.
        </p>
        <label className="check">
          <input
            type="checkbox"
            checked={draft.savedHostCommand}
            onChange={(e) => onChange({ ...draft, savedHostCommand: e.target.checked })}
          />
          Connect saved hosts with the ssh command
        </label>
        <p className="hint">
          Typed in a local terminal, ssh and the name of a saved host connects in that pane with the
          saved sign-in. exit brings the local terminal back. With options or user@ the normal ssh
          command runs.
        </p>
        <label className="check">
          <input
            type="checkbox"
            checked={draft.cleanLogin}
            onChange={(e) => onChange({ ...draft, cleanLogin: e.target.checked })}
          />
          Go straight to a clean prompt
        </label>
        <p className="hint">
          SSH logins, splits and automatic root start on an empty screen. The server&apos;s welcome
          text and the security report are left out; errors, questions and a weak security grade are
          still shown.
        </p>
        <label className="check">
          <input
            type="checkbox"
            checked={draft.newTabSameFolder}
            onChange={(e) => onChange({ ...draft, newTabSameFolder: e.target.checked })}
          />
          Open new tabs in the same folder
        </label>
        <p className="hint">
          A new tab starts where the terminal in front is, when both run the same shell.
        </p>
      </Section>
      <Section
        title="Copying and links"
        summary={onCount([draft.copyOnSelect, draft.clickableLinks, draft.osc52Enabled])}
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
        <Toggle
          checked={draft.osc52Enabled}
          managed={managed('osc52Enabled')}
          label="Let programs in the terminal set the clipboard (OSC 52: tmux, vim, agents over SSH)"
          hint="Write-only; a server can never read your clipboard. Turn off if you do not trust the servers you use."
          onChange={(v) => set('osc52Enabled', v)}
        />
      </Section>
      <Section
        title="Notifications"
        summary={onCount([draft.notifications, draft.attentionBadges, draft.commandNotify])}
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
        <Toggle
          checked={draft.commandNotify}
          label="Notify when a long command finishes while Fuyplex is in the background"
          hint="PowerShell, Command Prompt, Git Bash and WSL; SSH servers that send OSC 7 or OSC 133."
          onChange={(v) => set('commandNotify', v)}
        />
        {draft.commandNotify && (
          <label>
            Commands longer than (seconds)
            <input
              className="field"
              type="number"
              min={MIN_NOTIFY_SECONDS}
              max={MAX_NOTIFY_SECONDS}
              value={Number.isNaN(draft.commandNotifySeconds) ? '' : draft.commandNotifySeconds}
              onChange={(e) => set('commandNotifySeconds', e.target.valueAsNumber)}
            />
          </label>
        )}
      </Section>
      {draft.highlightEnabled && (
        <Section
          title="Highlighting rules"
          summary={`${draft.highlightRules.length} rule${draft.highlightRules.length === 1 ? '' : 's'}`}
        >
          <HighlightRules rules={draft.highlightRules} onChange={(r) => set('highlightRules', r)} />
        </Section>
      )}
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
            disabled={draft.redactLogs}
            checked={draft.castRecording && !draft.redactLogs}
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
          several lines is caught only in the exported report. Masking disables raw .cast recordings
          and omits lines over 65,536 characters. Changes apply to new sessions. Close existing
          sessions to stop their recordings.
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
          draft.errorReports,
          draft.shellTelemetryOff,
          draft.caseInsensitiveCd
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
        <Toggle
          checked={draft.shellTelemetryOff}
          managed={managed('shellTelemetryOff')}
          label="Stop shells from calling home (PowerShell and .NET telemetry, PowerShell update check)"
          hint="Sets the documented opt-out variables in terminals Fuyplex opens. Without them PowerShell 7 contacts Microsoft on every start."
          onChange={(v) => set('shellTelemetryOff', v)}
        />
        <Toggle
          checked={draft.caseInsensitiveCd}
          label="Ignore letter case in bash: Tab completion and cd (cd desktop → Desktop)"
          hint="Git Bash, WSL, MSYS2 and Cygwin. An exact name always wins; cd only switches when exactly one folder matches. PowerShell and cmd already ignore case. New terminals only."
          onChange={(v) => set('caseInsensitiveCd', v)}
        />
      </Section>
    </div>
  )
}
