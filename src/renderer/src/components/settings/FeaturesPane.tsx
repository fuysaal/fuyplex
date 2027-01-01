import { useManaged } from '../../policy'
import { useEffect, useState } from 'react'
import { chordParts } from '../../keys/chordLabel'
import { riskText } from './risks'
import ChordRecorder from './ChordRecorder'
import type { Draft } from './draft'
import { Toggle } from './Toggle'
import type { Host } from '../../../../shared/types'

interface Props {
  draft: Draft
  onChange(d: Draft): void
}

/** Settings > Features: every optional feature can be switched off here. */
export default function FeaturesPane({ draft, onChange }: Props): React.JSX.Element {
  const [recording, setRecording] = useState(false)
  const managed = useManaged()
  const [hotkey, setHotkey] = useState<string>('off')
  useEffect(() => {
    window.fuyplex.globalHotkeyStatus().then(setHotkey, () => setHotkey('off'))
  }, [])
  const set = <K extends keyof Draft>(k: K, v: Draft[K]): void => onChange({ ...draft, [k]: v })
  const [cliHosts, setCliHosts] = useState<Host[]>([])
  useEffect(() => {
    if (draft.cliEnabled) window.fuyplex.listHosts().then(setCliHosts, () => setCliHosts([]))
  }, [draft.cliEnabled])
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

  return (
    <div>
      <h2 className="pane-title">Features</h2>
      <p className="hint">
        What is switched off leaves the menus and Ctrl+K, and does nothing in the background.
      </p>
      <h3 className="feature-group">Hosts and files</h3>
      <Toggle
        checked={draft.sftpEnabled}
        label="SFTP file panels"
        hint="Browse, copy and edit files on SSH servers (Ctrl+Shift+O)."
        onChange={(v) => set('sftpEnabled', v)}
      />
      {draft.sftpEnabled && (
        <Toggle
          checked={draft.remoteEditEnabled}
          label="SFTP: edit remote files in a local editor (saving uploads them)"
          onChange={(v) => set('remoteEditEnabled', v)}
        />
      )}
      <Toggle
        checked={draft.terminalFileTransfer}
        label="SSH terminals: rz / sz (ZMODEM) and trz / tsz (trzsz) send and receive files"
        onChange={(v) => set('terminalFileTransfer', v)}
      />
      <p className="hint feature-hint">
        Type rz or trz on the server to send files from this PC; sz or tsz followed by file names to
        save them here. Fuyplex asks which files, or where to save. Built-in SSH only (not “Connect
        with Windows OpenSSH”); the server needs lrzsz or trzsz installed.
      </p>
      <Toggle
        checked={draft.tunnelsEnabled}
        label="Tunnels (SSH port forwards, Ctrl+Shift+T)"
        hint="Off closes the open tunnels. A tunnel of a host that uses Windows OpenSSH ends with its connection."
        onChange={(v) => set('tunnelsEnabled', v)}
      />
      <Toggle
        checked={draft.containersEnabled}
        label="Containers: open a shell in Docker, Podman and Kubernetes"
        hint="Fuyplex runs docker, podman and kubectl only while this is on, to list what is running."
        onChange={(v) => set('containersEnabled', v)}
      />
      <Toggle
        checked={draft.passwordManagersEnabled}
        label="Password managers: sign in with 1Password, Bitwarden or KeePassXC"
        hint="Off: Fuyplex starts none of them. A host that signs in with one asks for its password instead."
        onChange={(v) => set('passwordManagersEnabled', v)}
      />
      <Toggle
        checked={draft.keyManagerEnabled}
        label="SSH keys (create keys and install them on servers)"
        onChange={(v) => set('keyManagerEnabled', v)}
      />
      <Toggle
        checked={draft.latencyIndicator}
        label="Show the round trip (latency) in the corner of SSH terminals"
        hint="Measured with the SSH keepalive every 5 seconds while the pane is visible."
        onChange={(v) => set('latencyIndicator', v)}
      />
      <Toggle
        checked={draft.cliEnabled}
        managed={managed('cliEnabled')}
        label="Local command-line automation (CLI)"
        hint="Off by default. Only runs while Fuyplex is open and unlocked. Local encrypted IPC, no network listener or telemetry."
        onChange={(v) =>
          onChange({
            ...draft,
            cliEnabled: v,
            ...(v ? {} : { cliHostIds: [], cliElevateHostIds: [] })
          })
        }
      />
      {draft.cliEnabled && (
        <div className="feature-hint">
          <p className="hint">
            Select each saved SSH host allowed for non-interactive commands. Other local software
            running as you could request commands after you enable this. Root needs separate
            permission and non-interactive sudo.
          </p>
          {cliHosts
            .filter((h) => h.protocol === 'ssh')
            .map((h) => (
              <div key={h.id}>
                <Toggle
                  checked={draft.cliHostIds.includes(h.id)}
                  label={'Allow CLI: ' + h.name}
                  onChange={(v) =>
                    onChange({
                      ...draft,
                      cliHostIds: v
                        ? [...draft.cliHostIds, h.id]
                        : draft.cliHostIds.filter((id) => id !== h.id),
                      cliElevateHostIds: v
                        ? draft.cliElevateHostIds
                        : draft.cliElevateHostIds.filter((id) => id !== h.id)
                    })
                  }
                />
                {draft.cliHostIds.includes(h.id) &&
                  (h.elevate === 'sudo' || h.username.toLowerCase() === 'root') && (
                    <Toggle
                      checked={draft.cliElevateHostIds.includes(h.id)}
                      label={'Allow root login or explicit non-interactive sudo: ' + h.name}
                      onChange={(v) =>
                        set(
                          'cliElevateHostIds',
                          v
                            ? [...draft.cliElevateHostIds, h.id]
                            : draft.cliElevateHostIds.filter((id) => id !== h.id)
                        )
                      }
                    />
                  )}
              </div>
            ))}
        </div>
      )}
      <h3 className="feature-group">Terminal</h3>
      <Toggle
        checked={draft.snippetsEnabled}
        label="Snippets and macros (saved commands)"
        hint="Off keeps the saved ones; they come back when you turn this on."
        onChange={(v) => set('snippetsEnabled', v)}
      />
      {draft.snippetsEnabled && (
        <Toggle
          checked={draft.buttonBarEnabled}
          label="Button bar under the tabs (snippets and macros marked for it)"
          onChange={(v) => set('buttonBarEnabled', v)}
        />
      )}
      <Toggle
        checked={draft.workspacesEnabled}
        label="Workspaces (saved layouts with a command per terminal)"
        onChange={(v) => set('workspacesEnabled', v)}
      />
      <Toggle
        checked={draft.highlightEnabled}
        label="Highlight words and addresses in output"
        hint="Only the colour changes; copied text and logs stay as they are. Full-screen programs (vim, htop) are left alone. The rules are in General."
        onChange={(v) => set('highlightEnabled', v)}
      />
      <Toggle
        checked={draft.globalSearchEnabled}
        label="Find in all terminals (Ctrl+Shift+F)"
        onChange={(v) => set('globalSearchEnabled', v)}
      />
      <Toggle
        checked={draft.commandTimeline}
        label="Command timeline (Ctrl+Shift+Y): every command with its time, duration and exit code"
        hint="Kept in memory only, never written to disk unless you export it. Commands with passwords on the command line would show there."
        onChange={(v) => set('commandTimeline', v)}
      />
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
      <h3 className="feature-group">Tools</h3>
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
          {aiError} Install it from ollama.com, then run <code>ollama pull qwen2.5-coder:7b</code>.
        </p>
      )}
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
      <Toggle
        checked={draft.listenerEnabled}
        managed={managed('listenerEnabled')}
        label="Reverse-shell listener: catch an incoming shell as a tab (Ctrl+Shift+H)"
        hint="For authorised testing (CTF, pentest). Listens on a port you choose and can upgrade a raw shell to a full terminal."
        risk={riskText('listenerEnabled', draft)}
        onChange={(v) => set('listenerEnabled', v)}
      />
    </div>
  )
}
