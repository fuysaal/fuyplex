import { useEffect, useState } from 'react'
import RiskBadge from './RiskBadge'
import VaultSource from './VaultSource'
import VaultImport from './VaultImport'
import type { VaultItem } from '../../../shared/vaultItems'
import { draftProblem, draftToRef, refToDraft, type VaultDraft } from './vaultDraft'
import Dialog from './Dialog'
import { policyMessage } from '../policyText'
import ChordRecorder from './settings/ChordRecorder'
import { chordParts } from '../keys/chordLabel'
import { hotkeyClash } from '../hostHotkeys'
import type { Action } from '../keys/keybindings'
import { isAbsoluteLocalPath } from '../../../shared/keyPath'
import { isWindowsUi } from '../platform'
import {
  DEFAULT_PORT,
  MAX_FORWARDS,
  MAX_GROUP_NAME,
  type Forward,
  PROTOCOL_AUTH,
  type AuthKind,
  type Host,
  type HostInput,
  type Protocol,
  type SerialSettings,
  BAUD_RATES,
  DEFAULT_SERIAL,
  isComPort,
  HOST_TAGS,
  HOST_TAG_LABEL,
  isElevation,
  isHostTag,
  type Elevation,
  type HostTag,
  type ProxySpec
} from '../../../shared/types'
import type { FeatureSettings } from '../../../shared/featureSwitches'
import { ComboBox } from './ComboBox'

interface Props {
  /** null = new host */
  host: Host | null
  /** Existing groups, offered as suggestions. */
  groups: string[]
  /** Saved hosts; SSH ones can be picked as the jump host. */
  hosts: Host[]
  /** App shortcuts, so a host shortcut can be warned about when it clashes. */
  bindings: Record<string, Action>
  /** What a switched-off feature set up for this host stays saved; only its fields go. */
  features: FeatureSettings
  active: boolean
  onSaved(): void
  onCancel(): void
}

const AUTH_LABELS: Record<AuthKind, string> = {
  password: 'Password',
  key: 'Key file',
  agent: 'SSH agent',
  interactive: 'Interactive (keyboard)',
  kerberos: 'Kerberos (Windows sign-in)'
}

const PROTOCOL_LABELS: Record<Protocol, string> = {
  ssh: 'SSH (terminal)',
  rdp: 'RDP (Remote Desktop)',
  telnet: 'Telnet (unencrypted)',
  serial: 'Serial port (COM)'
}
/** RDP wording: "interactive" means the Windows client asks for the password. */
const RDP_AUTH_LABELS: Partial<Record<AuthKind, string>> = {
  password: 'Saved password',
  interactive: 'Ask when connecting'
}

const SAVE_ERRORS: Record<string, string> = {
  INVALID_HOST: 'Invalid host details',
  HOTKEY_TAKEN: 'Another host already uses this shortcut',
  SECRETS_UNAVAILABLE:
    'Password cannot be stored securely (on Linux a keyring such as GNOME Keyring or KWallet is needed); not saved'
}

/** Same rules as the main-process store; main stays authoritative. */
function validate(f: {
  protocol: Protocol
  name: string
  host: string
  port: string
  username: string
  auth: AuthKind
  keyPath: string
}): string | null {
  const port = Number(f.port)
  if (f.name.trim().length < 1 || f.name.trim().length > 100) return 'Name must be 1-100 characters'
  if (f.protocol === 'serial')
    return isComPort(f.host.trim()) ? null : 'Choose a COM port, e.g. COM3'
  if (f.host.trim() === '' || /\s/.test(f.host.trim())) return 'Invalid host'
  if (f.protocol === 'ssh' && f.username.trim() === '') return 'Username is required'
  if (!/^\d+$/.test(f.port) || port < 1 || port > 65535) return 'Port must be 1-65535'
  if (f.auth === 'key' && !isAbsoluteLocalPath(f.keyPath.trim(), isWindowsUi()))
    return 'Key file must be a full path'
  return null
}

/** The error is at the end of a long form: bring it into view when it appears. */
const showError = (el: HTMLElement | null): void => el?.scrollIntoView({ block: 'nearest' })

export default function HostEditor({
  host,
  groups,
  hosts,
  bindings,
  features,
  active,
  onSaved,
  onCancel
}: Props): React.JSX.Element {
  const [protocol, setProtocol] = useState<Protocol>(host?.protocol ?? 'ssh')
  const [x11, setX11] = useState(host?.x11 ?? false)
  const [agentForward, setAgentForward] = useState(host?.agentForward ?? false)
  const [systemSsh, setSystemSsh] = useState(host?.systemSsh ?? false)
  const [serial, setSerial] = useState<SerialSettings>(host?.serial ?? DEFAULT_SERIAL)
  const [comPorts, setComPorts] = useState<Array<{ path: string; label: string }>>([])
  useEffect(() => {
    if (protocol === 'serial') window.fuyplex.serialPorts().then(setComPorts, () => setComPorts([]))
  }, [protocol])
  const [jumpHostId, setJumpHostId] = useState<string>(host?.jumpHostId ?? '')
  const [proxyType, setProxyType] = useState<'' | ProxySpec['type']>(host?.proxy?.type ?? '')
  const [proxyHost, setProxyHost] = useState(
    host?.proxy && host.proxy.type !== 'command' ? host.proxy.host : ''
  )
  const [proxyPort, setProxyPort] = useState(
    host?.proxy && host.proxy.type !== 'command' ? String(host.proxy.port) : '1080'
  )
  const [proxyCommand, setProxyCommand] = useState(
    host?.proxy?.type === 'command' ? host.proxy.command : ''
  )
  // Ports are edited as text; checked on save.
  const [forwards, setForwards] = useState<
    Array<{ type: Forward['type']; bindPort: string; host: string; port: string }>
  >(
    (host?.forwards ?? []).map((f) => ({
      ...f,
      bindPort: String(f.bindPort),
      port: String(f.port)
    }))
  )
  const jumpChoices = hosts.filter((h) => h.protocol === 'ssh' && h.id !== host?.id)
  const [name, setName] = useState(host?.name ?? '')
  const [hostname, setHostname] = useState(host?.host ?? '')
  const [port, setPort] = useState(String(host?.port ?? 22))
  const [username, setUsername] = useState(host?.username ?? '')
  const [group, setGroup] = useState(host?.group ?? '')
  const [tag, setTag] = useState<HostTag | null>(host?.tag ?? null)
  const [auth, setAuth] = useState<AuthKind>(host?.auth ?? 'password')
  const [keyPath, setKeyPath] = useState(host?.keyPath ?? '')
  const [secret, setSecret] = useState('')
  const [clearSecret, setClearSecret] = useState(false)
  const [elevate, setElevate] = useState<Elevation | null>(host?.elevate ?? null)
  const [rootSecret, setRootSecret] = useState('')
  const [clearRoot, setClearRoot] = useState(false)
  const [vault, setVault] = useState<VaultDraft>(() => refToDraft(host?.vault))
  /** New host: the list of a password manager's entries instead of this form. */
  const [fromVault, setFromVault] = useState(false)
  const [hotkey, setHotkey] = useState<string | null>(host?.hotkey ?? null)
  const [recording, setRecordingKey] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const clash = hotkeyClash(hotkey, bindings, hosts, host?.id)

  const hasSecretField = auth === 'password' || auth === 'key'
  // SSH and Remote Desktop can take the password from a password manager.
  const canUseVault = hasSecretField && (protocol === 'ssh' || protocol === 'rdp')
  const usesVault = canUseVault && vault.kind !== ''
  // The built-in client types the password; Windows OpenSSH has no way to.
  const canElevate = protocol === 'ssh' && !systemSsh && auth !== 'kerberos'
  const savedRoot = host?.hasRootSecret === true && host.elevate === elevate

  /** Keeps port and auth valid for the new protocol; a custom port is kept. */
  const changeProtocol = (next: Protocol): void => {
    if (port === String(DEFAULT_PORT[protocol])) setPort(String(DEFAULT_PORT[next]))
    if (!PROTOCOL_AUTH[next].includes(auth)) setAuth(PROTOCOL_AUTH[next][0])
    setProtocol(next)
  }
  const authLabel = (k: AuthKind): string =>
    (protocol === 'rdp' ? RDP_AUTH_LABELS[k] : undefined) ?? AUTH_LABELS[k]
  const secretLabel = auth === 'key' ? 'Key passphrase' : 'Password'
  // Group Policy: no saved passwords on this PC.
  const [noSavedPasswords, setNoSavedPasswords] = useState(false)
  const [noAgentForwarding, setNoAgentForwarding] = useState(false)
  useEffect(() => {
    void window.fuyplex.getPolicy().then(
      (p) => {
        setNoSavedPasswords(p.disablePasswordSaving)
        setNoAgentForwarding(p.disableAgentForwarding)
      },
      () => {}
    )
  }, [])

  const cancel = (): void => {
    setSecret('')
    setRootSecret('')
    onCancel()
  }

  /** A picked password-manager entry fills what the user has not typed. */
  const fill = (i: VaultItem): void => {
    if (name.trim() === '') setName(i.title)
    if (username.trim() === '') setUsername(i.username)
    if (hostname.trim() === '' && i.host !== '') {
      // A port the user typed stays.
      if (port === String(DEFAULT_PORT[protocol])) setPort(String(i.port))
      if (!PROTOCOL_AUTH[i.protocol].includes(auth)) setAuth('password')
      setProtocol(i.protocol)
      setHostname(i.host)
    }
  }

  const browse = (): void => {
    void window.fuyplex.pickKeyFile().then((p) => {
      if (p) setKeyPath(p)
    })
  }

  const submit = (e: React.FormEvent): void => {
    e.preventDefault()
    const problem = validate({ protocol, name, host: hostname, port, username, auth, keyPath })
    if (problem) return setError(problem)
    if (clash) return setError(clash)
    const okPort = (v: string): boolean => /^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= 65535
    for (const f of forwards) {
      if (!okPort(f.bindPort)) return setError('Forward: local/server port must be 1-65535')
      if (f.type !== 'D' && (f.host.trim() === '' || /\s/.test(f.host.trim()) || !okPort(f.port))) {
        return setError('Forward: target host and port are required')
      }
    }
    let proxy: ProxySpec | null = null
    if (protocol === 'ssh' && proxyType === 'command') {
      if (!proxyCommand.trim()) return setError('Proxy: enter the command')
      proxy = { type: 'command', command: proxyCommand.trim() }
    } else if (protocol === 'ssh' && (proxyType === 'socks5' || proxyType === 'http')) {
      if (!proxyHost.trim() || /\s/.test(proxyHost.trim()) || !okPort(proxyPort))
        return setError('Proxy: host and port (1-65535) are required')
      proxy = { type: proxyType, host: proxyHost.trim(), port: Number(proxyPort) }
    }
    if (usesVault) {
      const vp = draftProblem(vault)
      if (vp) return setError(vp)
    }
    let secretValue: string | null | undefined
    if (hasSecretField && !usesVault) {
      if (clearSecret && host?.hasSecret) secretValue = null
      else if (secret !== '') secretValue = secret
    }
    const input: HostInput = {
      id: host?.id,
      protocol,
      name: name.trim(),
      host: hostname.trim(),
      port: Number(port),
      username: username.trim(),
      group: group.trim() === '' ? null : group.trim(),
      auth,
      keyPath: auth === 'key' ? keyPath.trim() : null,
      secret: secretValue,
      jumpHostId: protocol === 'ssh' && jumpHostId !== '' ? jumpHostId : null,
      proxy,
      forwards:
        protocol === 'ssh'
          ? forwards.map((f) => ({
              type: f.type,
              bindPort: Number(f.bindPort),
              host: f.type === 'D' ? '' : f.host.trim(),
              port: f.type === 'D' ? 0 : Number(f.port)
            }))
          : [],
      hotkey,
      x11: protocol === 'ssh' && x11,
      agentForward: protocol === 'ssh' && agentForward,
      systemSsh: protocol === 'ssh' && systemSsh,
      serial: protocol === 'serial' ? serial : null,
      tag,
      vault: usesVault ? draftToRef(vault) : null,
      elevate: canElevate ? elevate : null,
      rootSecret:
        !canElevate || !elevate
          ? null
          : clearRoot && savedRoot
            ? null
            : rootSecret !== ''
              ? rootSecret
              : undefined
    }
    setBusy(true)
    window.fuyplex.saveHost(input).then(
      () => {
        setBusy(false)
        setSecret('')
        setRootSecret('')
        onSaved()
      },
      (err: unknown) => {
        setBusy(false)
        const code = err instanceof Error ? err.message : ''
        setError(SAVE_ERRORS[code] ?? policyMessage(code) ?? 'Could not save')
      }
    )
  }

  if (fromVault)
    return (
      <VaultImport
        hosts={hosts}
        active={active}
        onSaved={onSaved}
        onCancel={() => setFromVault(false)}
      />
    )

  return (
    <Dialog
      active={active}
      label={host ? 'Edit host' : 'New host'}
      onEscape={cancel}
      className="editor"
    >
      <form onSubmit={submit}>
        <h2 className="dialog-title">{host ? 'Edit host' : 'New host'}</h2>
        {!host && features.passwordManagersEnabled && (
          <button type="button" className="from-vault" onClick={() => setFromVault(true)}>
            Add from KeePassXC, Bitwarden or 1Password…
          </button>
        )}
        <div className="editor-section-title">Connection</div>
        <div className="row editor-row-type">
          <label>
            Type
            <select
              className="field"
              value={protocol}
              onChange={(e) => changeProtocol(e.target.value as Protocol)}
            >
              {(Object.keys(PROTOCOL_LABELS) as Protocol[]).map((k) => (
                <option
                  key={k}
                  value={k}
                  // RDP starts the Windows client (mstsc); kept selectable for a host that already uses it.
                  disabled={
                    k === 'rdp' && window.fuyplex.platform !== 'win32' && protocol !== 'rdp'
                  }
                >
                  {k === 'rdp' && window.fuyplex.platform !== 'win32'
                    ? 'RDP (Windows only for now)'
                    : PROTOCOL_LABELS[k]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Name
            <input
              data-autofocus
              className="field"
              value={name}
              placeholder="web-01"
              onChange={(e) => setName(e.target.value)}
            />
          </label>
        </div>
        {protocol === 'serial' ? (
          <>
            <label>
              Port
              <ComboBox
                value={hostname}
                placeholder="COM3"
                spellCheck={false}
                options={comPorts.map((c) => ({ value: c.path, label: c.label }))}
                onChange={(v) => setHostname(v.toUpperCase())}
              />
            </label>
            <p className="hint">
              {comPorts.length > 0
                ? `Found: ${comPorts.map((c) => c.label).join(', ')}`
                : 'No COM port found: plug the cable in, or type the port name.'}
            </p>
            <div className="row">
              <label>
                Speed (baud)
                <select
                  className="field"
                  value={serial.baudRate}
                  onChange={(e) => setSerial({ ...serial, baudRate: Number(e.target.value) })}
                >
                  {BAUD_RATES.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Data bits
                <select
                  className="field"
                  value={serial.dataBits}
                  onChange={(e) =>
                    setSerial({
                      ...serial,
                      dataBits: Number(e.target.value) as SerialSettings['dataBits']
                    })
                  }
                >
                  {[8, 7, 6, 5].map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Parity
                <select
                  className="field"
                  value={serial.parity}
                  onChange={(e) =>
                    setSerial({ ...serial, parity: e.target.value as SerialSettings['parity'] })
                  }
                >
                  {['none', 'even', 'odd', 'mark', 'space'].map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Stop bits
                <select
                  className="field"
                  value={serial.stopBits}
                  onChange={(e) =>
                    setSerial({ ...serial, stopBits: Number(e.target.value) as 1 | 2 })
                  }
                >
                  <option value={1}>1</option>
                  <option value={2}>2</option>
                </select>
              </label>
            </div>
          </>
        ) : (
          <div className="row editor-row-address">
            <label>
              Host
              <input
                className="field"
                value={hostname}
                placeholder="server.example.com or 10.0.0.5"
                spellCheck={false}
                onChange={(e) => setHostname(e.target.value)}
              />
            </label>
            <label>
              Port
              <input className="field" value={port} onChange={(e) => setPort(e.target.value)} />
            </label>
          </div>
        )}
        {protocol === 'telnet' && (
          <p className="form-error">
            Telnet sends everything, passwords included, unencrypted. Use it only on trusted
            networks or for devices without SSH.
          </p>
        )}
        <div className="row">
          {protocol !== 'serial' && protocol !== 'telnet' && (
            <label>
              {protocol === 'ssh' ? 'Username' : 'Username (optional)'}
              <input
                className="field"
                value={username}
                spellCheck={false}
                onChange={(e) => setUsername(e.target.value)}
              />
            </label>
          )}
          <label>
            Group
            <ComboBox
              value={group}
              maxLength={MAX_GROUP_NAME}
              options={groups.map((g) => ({ value: g }))}
              onChange={setGroup}
            />
          </label>
        </div>
        <div className="row editor-row-env">
          <label>
            Environment
            <select
              className="field"
              value={tag ?? ''}
              onChange={(e) => setTag(isHostTag(e.target.value) ? e.target.value : null)}
            >
              <option value="">None</option>
              {HOST_TAGS.map((t) => (
                <option key={t} value={t}>
                  {HOST_TAG_LABEL[t]}
                </option>
              ))}
            </select>
          </label>
          {tag === 'prod' && (
            <p className="hint">
              Production: its tabs and terminals are marked red, and pasting several lines into it
              always asks first.
            </p>
          )}
        </div>
        {(protocol === 'ssh' || protocol === 'rdp') && (
          <div className="editor-section-title">Sign-in</div>
        )}
        {(protocol === 'ssh' || protocol === 'rdp') && (
          <label>
            Authentication
            <select
              className="field"
              value={auth}
              onChange={(e) => setAuth(e.target.value as AuthKind)}
            >
              {PROTOCOL_AUTH[protocol].map((k) => (
                <option key={k} value={k}>
                  {authLabel(k)}
                </option>
              ))}
            </select>
          </label>
        )}
        {auth === 'key' && (
          <label>
            Key path
            <span className="row">
              <input
                className="field"
                value={keyPath}
                spellCheck={false}
                onChange={(e) => setKeyPath(e.target.value)}
              />
              <button type="button" onClick={browse}>
                Browse…
              </button>
            </span>
          </label>
        )}
        {canUseVault && (features.passwordManagersEnabled || usesVault) && (
          <VaultSource draft={vault} onChange={setVault} onFill={fill} secretLabel={secretLabel} />
        )}
        {hasSecretField && !usesVault && noSavedPasswords && (
          <p className="hint managed-hint">
            Your administrator does not allow saved passwords: Fuyplex asks for it when connecting.
          </p>
        )}
        {hasSecretField && !usesVault && !noSavedPasswords && (
          <>
            <label>
              {secretLabel}
              <input
                className="field"
                type="password"
                autoComplete="new-password"
                value={secret}
                placeholder={host?.hasSecret ? 'Type to change' : ''}
                onChange={(e) => setSecret(e.target.value)}
              />
            </label>
            {host?.hasSecret && (
              <label className="check">
                <input
                  type="checkbox"
                  checked={clearSecret}
                  onChange={(e) => setClearSecret(e.target.checked)}
                />
                Remove saved password
              </label>
            )}
          </>
        )}
        {canElevate && (
          <>
            <label>
              After login
              <select
                className="field"
                value={elevate ?? ''}
                onChange={(e) => setElevate(isElevation(e.target.value) ? e.target.value : null)}
              >
                <option value="">Stay as this user</option>
                <option value="su">Become root with su</option>
                <option value="sudo">Become root with sudo</option>
              </select>
            </label>
            {elevate && !noSavedPasswords && (
              <label>
                {elevate === 'su' ? 'Root password' : 'sudo password'}
                <input
                  className="field"
                  type="password"
                  autoComplete="new-password"
                  value={rootSecret}
                  placeholder={
                    savedRoot
                      ? 'Type to change'
                      : elevate === 'sudo' && auth === 'password'
                        ? 'Empty: the login password'
                        : 'Empty: asked in the terminal'
                  }
                  onChange={(e) => setRootSecret(e.target.value)}
                />
              </label>
            )}
            {elevate && !noSavedPasswords && savedRoot && (
              <label className="check">
                <input
                  type="checkbox"
                  checked={clearRoot}
                  onChange={(e) => setClearRoot(e.target.checked)}
                />
                Remove saved {elevate === 'su' ? 'root' : 'sudo'} password
              </label>
            )}
          </>
        )}
        <div className="editor-section-title">Options</div>
        <div className="hotkey-field">
          <span id="host-hotkey-label">Shortcut</span>
          <div className="hotkey-row" role="group" aria-labelledby="host-hotkey-label">
            {recording ? (
              <ChordRecorder
                canRemove={hotkey !== null}
                onChord={(c) => {
                  setHotkey(c)
                  setRecordingKey(false)
                }}
                onCancel={() => setRecordingKey(false)}
                onRemove={() => {
                  setHotkey(null)
                  setRecordingKey(false)
                }}
              />
            ) : (
              <>
                <span className={'hotkey-value' + (hotkey ? '' : ' none')}>
                  {hotkey ? chordParts(hotkey).map((k) => <kbd key={k}>{k}</kbd>) : 'None'}
                </span>
                <button type="button" onClick={() => setRecordingKey(true)}>
                  {hotkey ? 'Change' : 'Set shortcut'}
                </button>
                {hotkey && (
                  <button type="button" onClick={() => setHotkey(null)}>
                    Remove
                  </button>
                )}
              </>
            )}
          </div>
          {clash && !recording && <small className="field-warning">{clash}</small>}
        </div>
        {protocol === 'ssh' && (
          <>
            <label className="check">
              <input type="checkbox" checked={x11} onChange={(e) => setX11(e.target.checked)} />
              X11 forwarding
            </label>
            <p className="hint editor-hint">
              Graphical programs on the server show on this PC. Needs an X server such as VcXsrv
              with access control off (Settings &gt; Connections).
            </p>
            <label className="check">
              <input
                type="checkbox"
                checked={agentForward && !noAgentForwarding}
                disabled={noAgentForwarding}
                onChange={(e) => setAgentForward(e.target.checked)}
              />
              Agent forwarding (ssh -A)
              {agentForward && !noAgentForwarding && (
                <RiskBadge why="Root on this server can use the keys in your SSH agent while you are connected." />
              )}
            </label>
            {noAgentForwarding ? (
              <p className="hint editor-hint managed-hint">
                Turned off by your administrator for every host.
              </p>
            ) : agentForward ? (
              <div className="risk-note editor-hint" role="note">
                <strong>Only for servers you trust.</strong> While you are connected, anyone with
                root on this server can use the keys in your SSH agent to log in elsewhere as you.
                They cannot copy the keys. Prefer a jump host where you can.
              </div>
            ) : (
              <p className="hint editor-hint">
                Lets <code>git</code> and <code>ssh</code> on the server use the keys in your SSH
                agent (Windows OpenSSH agent or Pageant, Settings &gt; Connections).
              </p>
            )}
            <label className="check">
              <input
                type="checkbox"
                checked={systemSsh || auth === 'kerberos'}
                disabled={auth === 'kerberos'}
                onChange={(e) => setSystemSsh(e.target.checked)}
              />
              Connect with Windows OpenSSH (certificates and security keys)
            </label>
            {auth === 'kerberos' && (
              <div className="info-note editor-hint" role="note">
                Kerberos logs in with your Windows sign-in (a domain account): no password is asked
                or saved. Windows OpenSSH does it, so this host always uses it. The server needs
                GSSAPIAuthentication yes and a host principal (host/{hostname || 'server'}); use the
                name the domain knows, not an IP address. Your ticket is not handed on to the
                server.
              </div>
            )}
            {systemSsh ? (
              <div className="info-note editor-hint" role="note">
                Windows&apos; own <code>ssh.exe</code> logs in: SSH certificates (
                <code>&lt;key&gt;-cert.pub</code> next to the key), security keys (FIDO2, YubiKey)
                and your <code>~/.ssh/config</code> work. SFTP, tunnels, jump hosts and reconnect
                still work. Differences: passwords are typed when asked (a saved password is not
                used), the agent is the Windows OpenSSH agent and there is no latency indicator. A
                SOCKS or HTTP proxy works for a direct connection, not together with jump hosts.
                <br />
                Security key tip: create the key with <code>ssh-keygen -t ecdsa-sk</code>, which
                works with every FIDO2 key. <code>ed25519-sk</code> needs a YubiKey with firmware
                5.2.3 or later and often fails on Windows. Windows Hello cannot stand in for a
                security key here.
              </div>
            ) : (
              <p className="hint editor-hint">
                For SSH certificates or security keys (FIDO2, YubiKey), which the built-in client
                cannot use.
              </p>
            )}
          </>
        )}
        {protocol === 'ssh' && (
          <details
            className="editor-advanced"
            open={jumpHostId !== '' || (features.tunnelsEnabled && forwards.length > 0)}
          >
            <summary>
              {features.tunnelsEnabled
                ? 'Jump host, proxy and port forwarding'
                : 'Jump host and proxy'}
            </summary>
            <label>
              Jump host (connect through)
              <select
                className="field"
                value={jumpHostId}
                onChange={(e) => setJumpHostId(e.target.value)}
              >
                <option value="">None (direct)</option>
                {jumpChoices.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.name} ({h.username}@{h.host})
                  </option>
                ))}
              </select>
            </label>
            <label>
              Proxy (when there is no jump host)
              <select
                className="field"
                value={proxyType}
                disabled={jumpHostId !== ''}
                onChange={(e) => {
                  const v = e.target.value as '' | ProxySpec['type']
                  setProxyType(v)
                  if (v === 'http' && proxyPort === '1080') setProxyPort('8080')
                  if (v === 'socks5' && proxyPort === '8080') setProxyPort('1080')
                }}
              >
                <option value="">None (direct)</option>
                <option value="socks5">SOCKS5 proxy</option>
                <option value="http">HTTP proxy (CONNECT)</option>
                <option value="command">Proxy command</option>
              </select>
            </label>
            {(proxyType === 'socks5' || proxyType === 'http') && (
              <div className="row">
                <label className="grow">
                  Proxy host
                  <input
                    className="field"
                    value={proxyHost}
                    spellCheck={false}
                    placeholder="proxy.company.lan"
                    onChange={(e) => setProxyHost(e.target.value)}
                  />
                </label>
                <label className="port">
                  Proxy port
                  <input
                    className="field"
                    value={proxyPort}
                    onChange={(e) => setProxyPort(e.target.value)}
                  />
                </label>
              </div>
            )}
            {proxyType === 'command' && (
              <label>
                Proxy command (%h = server, %p = port; run directly, no shell)
                <input
                  className="field mono"
                  value={proxyCommand}
                  spellCheck={false}
                  placeholder="ncat --proxy proxy:8080 --proxy-type http --proxy-auth user:pass %h %p"
                  onChange={(e) => setProxyCommand(e.target.value)}
                />
              </label>
            )}
            {features.tunnelsEnabled && (
              <div className="forward-list" aria-label="Port forwards">
                {forwards.map((f, i) => {
                  const set = (patch: Partial<typeof f>): void =>
                    setForwards((l) => l.map((x, j) => (j === i ? { ...x, ...patch } : x)))
                  return (
                    <div className="forward-row" key={i}>
                      <select
                        className="field"
                        aria-label="Forward type"
                        value={f.type}
                        onChange={(e) => set({ type: e.target.value as Forward['type'] })}
                      >
                        <option value="L">Local (-L)</option>
                        <option value="R">Remote (-R)</option>
                        <option value="D">SOCKS (-D)</option>
                      </select>
                      <input
                        className="field"
                        aria-label={f.type === 'R' ? 'Server port' : 'Local port'}
                        placeholder={f.type === 'R' ? 'server port' : 'local port'}
                        value={f.bindPort}
                        onChange={(e) => set({ bindPort: e.target.value })}
                      />
                      {f.type !== 'D' && (
                        <>
                          <span className="forward-arrow">→</span>
                          <input
                            className="field"
                            aria-label="Target host"
                            placeholder={
                              f.type === 'L' ? 'host (from server)' : 'host (from this PC)'
                            }
                            spellCheck={false}
                            value={f.host}
                            onChange={(e) => set({ host: e.target.value })}
                          />
                          <input
                            className="field"
                            aria-label="Target port"
                            placeholder="port"
                            value={f.port}
                            onChange={(e) => set({ port: e.target.value })}
                          />
                        </>
                      )}
                      <button
                        type="button"
                        aria-label="Remove forward"
                        onClick={() => setForwards((l) => l.filter((_, j) => j !== i))}
                      >
                        ×
                      </button>
                    </div>
                  )
                })}
                {forwards.length < MAX_FORWARDS && (
                  <button
                    type="button"
                    className="link-button"
                    onClick={() =>
                      setForwards((l) => [
                        ...l,
                        { type: 'L', bindPort: '', host: '127.0.0.1', port: '' }
                      ])
                    }
                  >
                    + Add forward
                  </button>
                )}
                <p className="hint">
                  Forwards open while a terminal to this host is connected and listen on 127.0.0.1
                  only.
                </p>
              </div>
            )}
          </details>
        )}
        {error && (
          <p key={error} className="form-error" role="alert" ref={showError}>
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <button type="button" onClick={cancel}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={busy}>
            Save
          </button>
        </div>
      </form>
    </Dialog>
  )
}
