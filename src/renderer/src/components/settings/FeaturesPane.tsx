import { MANAGED_HINT, useManaged } from '../../policy'
import { useEffect, useState } from 'react'
import {
  DEFAULT_HIGHLIGHTS,
  HIGHLIGHT_COLORS,
  HIGHLIGHT_HEX,
  MAX_HIGHLIGHT_RULES,
  MAX_NOTIFY_SECONDS,
  MAX_PATTERN,
  MIN_NOTIFY_SECONDS,
  isHighlightRule,
  type HighlightColor,
  type HighlightRule
} from '../../../../shared/features'
import { chordParts } from '../../keys/chordLabel'
import type { SshAgentKind } from '../../../../shared/types'
import RiskBadge from '../RiskBadge'
import { riskText } from './risks'
import ChordRecorder from './ChordRecorder'
import type { Draft } from './draft'
import { Section } from './Section'

interface Props {
  draft: Draft
  onChange(d: Draft): void
}

/** A checkbox row with an explanation under it. */
function Toggle({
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

/** Settings > Features: every optional feature can be switched off here. */
export default function FeaturesPane({ draft, onChange }: Props): React.JSX.Element {
  const [recording, setRecording] = useState(false)
  const managed = useManaged()
  const [editors, setEditors] = useState<Array<{ name: string; path: string }>>([])
  const [hotkey, setHotkey] = useState<string>('off')
  useEffect(() => {
    window.fuyplex.detectEditors().then(setEditors, () => setEditors([]))
    window.fuyplex.globalHotkeyStatus().then(setHotkey, () => setHotkey('off'))
  }, [])
  const set = <K extends keyof Draft>(k: K, v: Draft[K]): void => onChange({ ...draft, [k]: v })
  const [models, setModels] = useState<string[] | null>(null)
  const [aiError, setAiError] = useState<string | null>(null)
  const loadModels = (): void => {
    setAiError(null)
    window.fuyplex.aiModels().then(
      (m) => setModels(m),
      (e: unknown) => {
        setModels([])
        setAiError(
          e instanceof Error && e.message === 'AI_NOT_RUNNING'
            ? `Ollama is not running on 127.0.0.1:${draft.aiPort}.`
            : 'Could not read the model list.'
        )
      }
    )
  }
  const rules = draft.highlightRules
  const known = editors.some((e) => e.path === draft.externalEditor)

  return (
    <div>
      <h2 className="pane-title">Features</h2>

      <Section title="Session">
        <Toggle
          checked={draft.restoreSession}
          label="Restore tabs, splits, connections and folders on start"
          hint="SSH tabs reconnect (asking for passwords that are not saved)."
          onChange={(v) => set('restoreSession', v)}
        />
        <Toggle
          checked={draft.workspacesEnabled}
          label="Workspaces (saved layouts with a command per terminal)"
          onChange={(v) => set('workspacesEnabled', v)}
        />
      </Section>
      <Section title="Show Fuyplex from anywhere">
        <Toggle
          checked={draft.globalHotkeyEnabled}
          label="System-wide shortcut shows or hides Fuyplex"
          hint="Works in every program, so pick a combination they do not use. Fuyplex is also found by typing “Fuyplex” in the Start menu."
          onChange={(v) => set('globalHotkeyEnabled', v)}
        />
        {draft.globalHotkeyEnabled && (
          <div className="hotkey-row">
            {recording ? (
              <ChordRecorder
                canRemove={false}
                onChord={(c) => {
                  setRecording(false)
                  if (/(ctrl|alt|meta)\+/.test(c)) set('globalHotkey', c)
                }}
                onCancel={() => setRecording(false)}
                onRemove={() => setRecording(false)}
              />
            ) : (
              <>
                <span className="hotkey-value">
                  {chordParts(draft.globalHotkey).map((k) => (
                    <kbd key={k}>{k}</kbd>
                  ))}
                </span>
                <button onClick={() => setRecording(true)}>Change</button>
                {/^ctrl\+alt\+[^+]$/.test(draft.globalHotkey) && (
                  <span className="field-warning">
                    Ctrl+Alt is AltGr on many keyboards (Turkish AltGr+T types ₺): that character
                    would stop working everywhere
                  </span>
                )}
                {hotkey === 'taken' && (
                  <span className="form-error">
                    Another program uses this combination: pick another
                  </span>
                )}
              </>
            )}
          </div>
        )}
      </Section>
      <Section title="Terminal">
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
        <Toggle
          checked={draft.buttonBarEnabled}
          label="Button bar under the tabs (snippets and macros marked for it)"
          onChange={(v) => set('buttonBarEnabled', v)}
        />
        <Toggle
          checked={draft.globalSearchEnabled}
          label="Find in all terminals (Ctrl+Shift+F)"
          onChange={(v) => set('globalSearchEnabled', v)}
        />
        <Toggle
          checked={draft.highlightEnabled}
          label="Highlight words and addresses in output"
          hint="Only the colour changes; copied text and logs stay as they are. Full-screen programs (vim, htop) are left alone."
          onChange={(v) => set('highlightEnabled', v)}
        />
        {draft.highlightEnabled && (
          <div className="rules">
            {rules.map((r, i) => (
              <RuleRow
                key={i}
                rule={r}
                onChange={(n) =>
                  set(
                    'highlightRules',
                    rules.map((x, j) => (j === i ? n : x))
                  )
                }
                onRemove={() =>
                  set(
                    'highlightRules',
                    rules.filter((_, j) => j !== i)
                  )
                }
              />
            ))}
            <div className="rules-actions">
              <button
                disabled={rules.length >= MAX_HIGHLIGHT_RULES}
                onClick={() =>
                  set('highlightRules', [
                    ...rules,
                    { pattern: 'keyword', regex: false, color: 'magenta', notify: false }
                  ])
                }
              >
                Add rule
              </button>
              <button onClick={() => set('highlightRules', DEFAULT_HIGHLIGHTS)}>
                Reset to defaults
              </button>
            </div>
          </div>
        )}
      </Section>
      <Section title="Files">
        <Toggle
          checked={draft.terminalFileTransfer}
          label="SSH terminals: rz / sz (ZMODEM) and trz / tsz (trzsz) send and receive files"
          onChange={(v) => set('terminalFileTransfer', v)}
        />
        <p className="hint feature-hint">
          Type rz or trz on the server to send files from this PC; sz or tsz followed by file names
          to save them here. Fuyplex asks which files, or where to save. Built-in SSH only (not
          “Connect with Windows OpenSSH”); the server needs lrzsz or trzsz installed.
        </p>
        <Toggle
          checked={draft.remoteEditEnabled}
          label="SFTP: edit remote files in a local editor (saving uploads them)"
          onChange={(v) => set('remoteEditEnabled', v)}
        />
        {draft.remoteEditEnabled && (
          <label>
            Editor
            <select
              className="field"
              value={draft.externalEditor}
              onChange={(e) => {
                if (e.target.value !== '__pick') return set('externalEditor', e.target.value)
                void window.fuyplex.pickEditor().then((p) => p && set('externalEditor', p))
              }}
            >
              <option value="">Windows default for the file type</option>
              {editors.map((e) => (
                <option key={e.path} value={e.path}>
                  {e.name}
                </option>
              ))}
              {draft.externalEditor && !known && (
                <option value={draft.externalEditor}>{draft.externalEditor}</option>
              )}
              <option value="__pick">Other program…</option>
            </select>
          </label>
        )}
      </Section>
      <Section title="Projects and evidence">
        <Toggle
          checked={draft.projectModeEnabled}
          label="Project (engagement) mode: the Project tab, scope checks and evidence"
          hint="Ctrl+Shift+U opens it; Ctrl+Shift+E keeps the selected output as evidence. New session logs are filed under the active project."
          onChange={(v) => set('projectModeEnabled', v)}
        />
        {draft.projectModeEnabled && (
          <Toggle
            checked={draft.scopeWarnings}
            label="Warn when a connection is outside the active project's scope"
            onChange={(v) => set('scopeWarnings', v)}
          />
        )}
      </Section>
      <Section title="Local AI">
        <Toggle
          checked={draft.aiEnabled}
          managed={managed('aiEnabled')}
          label="Local AI assistant (Ctrl+Shift+I): a command from plain words, or an explanation of selected text"
          hint="Uses Ollama on this PC only (127.0.0.1). Prompts and terminal text never leave the computer. Suggested commands are typed, never run."
          onChange={(v) => {
            set('aiEnabled', v)
            if (v && models === null) loadModels()
          }}
        />
        {draft.aiEnabled && (
          <Toggle
            checked={draft.agentConfirmRisky}
            label="Agent: ask before a command that can delete data or stop something"
            hint="Off: such commands run without asking. PRODUCTION hosts still ask while their guard (Settings > General) is on."
            risk={riskText('agentConfirmRisky', draft)}
            onChange={(v) => set('agentConfirmRisky', v)}
          />
        )}
        {draft.aiEnabled && (
          <div className="row ai-settings">
            <label>
              Model
              <select
                className="field"
                value={draft.aiModel}
                onFocus={() => models === null && loadModels()}
                onChange={(e) => set('aiModel', e.target.value)}
              >
                <option value="">First installed model</option>
                {draft.aiModel && !models?.includes(draft.aiModel) && (
                  <option value={draft.aiModel}>{draft.aiModel}</option>
                )}
                {(models ?? []).map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Ollama port
              <input
                className="field"
                type="number"
                min={1}
                max={65535}
                value={draft.aiPort}
                onChange={(e) => {
                  const n = Number(e.target.value)
                  if (Number.isInteger(n) && n >= 1 && n <= 65535) set('aiPort', n)
                }}
              />
            </label>
            <button type="button" onClick={loadModels}>
              Find models
            </button>
          </div>
        )}
        {draft.aiEnabled && aiError && (
          <p className="form-error" role="alert">
            {aiError} Install it from ollama.com, then run <code>ollama pull qwen2.5-coder:7b</code>
            .
          </p>
        )}
      </Section>
      <Section title="Connections">
        <Toggle
          checked={draft.sshAuditEnabled}
          managed={managed('sshAuditEnabled')}
          label="Check a server's security on connect (SSH ciphers and Terrapin; RDP NLA and old RDP security)"
          hint="A short report when you connect. Only the server you connect to is asked; nothing is sent anywhere else."
          risk={riskText('sshAuditEnabled', draft)}
          onChange={(v) => set('sshAuditEnabled', v)}
        />
        {draft.sshAuditEnabled && (
          <Toggle
            checked={draft.sshAuditTips}
            label="Add hardening tips with sources (root login, password login, weak algorithms the server still offers)"
            onChange={(v) => set('sshAuditTips', v)}
          />
        )}
        <Toggle
          checked={draft.osc52Enabled}
          managed={managed('osc52Enabled')}
          label="Let programs in the terminal set the clipboard (OSC 52: tmux, vim, agents over SSH)"
          hint="Write-only; a server can never read your clipboard. Turn off if you do not trust the servers you use."
          onChange={(v) => set('osc52Enabled', v)}
        />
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
        <Toggle
          checked={draft.commandTimeline}
          label="Command timeline (Ctrl+Shift+Y): every command with its time, duration and exit code"
          hint="Kept in memory only, never written to disk unless you export it. Commands with passwords on the command line would show there."
          onChange={(v) => set('commandTimeline', v)}
        />
        <Toggle
          checked={draft.latencyIndicator}
          label="Show the round trip (latency) in the corner of SSH terminals"
          hint="Measured with the SSH keepalive every 5 seconds while the pane is visible."
          onChange={(v) => set('latencyIndicator', v)}
        />
        <Toggle
          checked={draft.autoReconnect}
          label="Reconnect an SSH session the network dropped (keeps the tab)"
          onChange={(v) => set('autoReconnect', v)}
        />
        <Toggle
          checked={draft.listenerEnabled}
          managed={managed('listenerEnabled')}
          label="Reverse-shell listener: catch an incoming shell as a tab (Ctrl+Shift+H)"
          hint="For authorised testing (CTF, pentest). Listens on a port you choose and can upgrade a raw shell to a full terminal."
          risk={riskText('listenerEnabled', draft)}
          onChange={(v) => set('listenerEnabled', v)}
        />
      </Section>
      <Section title="SSH">
        <Toggle
          checked={draft.keyManagerEnabled}
          label="SSH keys (create keys and install them on servers)"
          onChange={(v) => set('keyManagerEnabled', v)}
        />
        <label>
          X server for X11 forwarding
          <input
            className="field mono"
            value={draft.x11Display}
            spellCheck={false}
            onChange={(e) => set('x11Display', e.target.value)}
          />
        </label>
        <p className="hint feature-hint">
          Turn X11 on per host (Edit host). Needs an X server on this PC, such as VcXsrv or X410.
        </p>
        <label>
          SSH agent
          <select
            className="field"
            value={draft.sshAgent}
            onChange={(e) => set('sshAgent', e.target.value as SshAgentKind)}
          >
            <option value="auto">Automatic (Windows OpenSSH agent, else Pageant)</option>
            <option value="openssh">Windows OpenSSH agent</option>
            <option value="pageant">Pageant (PuTTY)</option>
          </select>
        </label>
        <p className="hint feature-hint">
          Used by hosts that log in with the agent, by quick connect, and for agent forwarding (Edit
          host). Keys stay in the agent; Fuyplex never sees them.
        </p>
      </Section>
    </div>
  )
}
