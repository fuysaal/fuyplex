import { useEffect, useState } from 'react'
import type { SshAgentKind } from '../../../../shared/types'
import { useManaged } from '../../policy'
import type { Draft } from './draft'
import { riskText } from './risks'
import { Section } from './Section'
import { Toggle } from './Toggle'

interface Props {
  draft: Draft
  onChange(d: Draft): void
}

/** Settings > Connections: how SSH and SFTP behave. */
export default function ConnectionsPane({ draft, onChange }: Props): React.JSX.Element {
  const managed = useManaged()
  const [editors, setEditors] = useState<Array<{ name: string; path: string }>>([])
  useEffect(() => {
    window.fuyplex.detectEditors().then(setEditors, () => setEditors([]))
  }, [])
  const set = <K extends keyof Draft>(k: K, v: Draft[K]): void => onChange({ ...draft, [k]: v })
  const known = editors.some((e) => e.path === draft.externalEditor)

  return (
    <div>
      <h2 className="pane-title">Connections</h2>
      <Toggle
        checked={draft.autoReconnect}
        label="Reconnect an SSH session the network dropped (keeps the tab)"
        onChange={(v) => set('autoReconnect', v)}
      />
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
      {draft.sftpEnabled && (
        <Toggle
          checked={draft.sftpFollowTerminal}
          label="SFTP: follow the folder of the terminal it was opened from"
          onChange={(v) => set('sftpFollowTerminal', v)}
        />
      )}
      {draft.sftpEnabled && draft.remoteEditEnabled && (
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
      <Section title="Advanced" summary="X11">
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
      </Section>
    </div>
  )
}
