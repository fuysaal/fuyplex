import { licenseMessage } from '../../licenseText'
import { useEffect, useState } from 'react'
import {
  BACKUP_SECTIONS,
  CLOUD_PROVIDERS,
  type CloudProvider,
  type CloudRequest,
  SECTION_LABELS,
  type BackupSection,
  type ExportFormat,
  type ImportPreview,
  type ImportResult,
  type ImportSource,
  type SyncInfo
} from '../../../../shared/backup'
import { Section } from './Section'

const MIN_PASS = 8

interface Props {
  /** After an import: reload what changed. */
  onImported(r: ImportResult): void
}

const code = (e: unknown): string => (e instanceof Error ? e.message : '')

const READ_ERRORS: Record<string, string> = {
  NOT_A_BACKUP: 'This file is not a Fuyplex backup',
  BACKUP_TOO_NEW: 'This backup comes from a newer Fuyplex: update Fuyplex first',
  NOTHING_FOUND: 'No hosts or settings were found there',
  NO_SYNC_FOLDER: 'Choose a sync folder first',
  TOO_LARGE: 'The file is too large (over 20 MB)'
}

const CLOUD_NAMES: Record<CloudProvider, string> = {
  aws: 'AWS EC2',
  azure: 'Azure VMs',
  gcp: 'Google Cloud (Compute Engine)',
  digitalocean: 'DigitalOcean droplets',
  hetzner: 'Hetzner Cloud servers'
}
/** What the second box names for each provider. */
const CLOUD_ACCOUNT: Record<CloudProvider, string> = {
  aws: 'Profile',
  azure: 'Subscription',
  gcp: 'Project id',
  digitalocean: 'Context',
  hetzner: ''
}

const FORMATS: Array<{ id: ExportFormat; label: string; hint: string }> = [
  {
    id: 'fuyplex',
    label: 'Fuyplex backup (.fuyplex)',
    hint: 'Everything you pick below, to set up Fuyplex on another PC or keep a copy. Plain JSON: readable, nothing locked in.'
  },
  {
    id: 'sshConfig',
    label: 'OpenSSH config',
    hint: 'SSH hosts with their users, ports, keys, jump hosts and tunnels. Works with ssh, VS Code Remote, WinSCP and most SSH clients. No passwords.'
  },
  {
    id: 'csv',
    label: 'CSV host list',
    hint: 'Name, protocol, address, port, user and group of every host, for a spreadsheet or an inventory. No passwords.'
  },
  {
    id: 'putty',
    label: 'PuTTY sessions (.reg)',
    hint: 'SSH, Telnet and serial hosts as PuTTY saved sessions: double-click the file to add them. Also read by KiTTY, WinSCP and MobaXterm. No passwords or keys.'
  },
  {
    id: 'ansible',
    label: 'Ansible inventory',
    hint: 'SSH hosts with their addresses, ports, users and keys, one section per group, for ansible and ansible-playbook. No passwords.'
  },
  {
    id: 'windowsTerminal',
    label: 'Windows Terminal profiles',
    hint: 'Each SSH host becomes a Windows Terminal profile that runs OpenSSH. Saved in Windows Terminal’s Fragments folder, it shows up the next time Windows Terminal starts.'
  }
]

/** Settings > Import / Export: move hosts and settings to another PC or program. */
export default function BackupPane({ onImported }: Props): React.JSX.Element {
  const [format, setFormat] = useState<ExportFormat>('fuyplex')
  const [sections, setSections] = useState<BackupSection[]>([...BACKUP_SECTIONS])
  const [withSecrets, setWithSecrets] = useState(false)
  const [pass, setPass] = useState('')
  const [pass2, setPass2] = useState('')
  const [exportMsg, setExportMsg] = useState<{ error: boolean; text: string } | null>(null)

  const [pv, setPv] = useState<ImportPreview | null>(null)
  const [take, setTake] = useState<BackupSection[]>([])
  const [dup, setDup] = useState<'update' | 'skip'>('update')
  const [importPass, setImportPass] = useState('')
  const [keepVault, setKeepVault] = useState(false)
  const [busy, setBusy] = useState(false)
  const [importMsg, setImportMsg] = useState<{ error: boolean; text: string } | null>(null)
  const [result, setResult] = useState<ImportResult | null>(null)
  const [cloud, setCloud] = useState<CloudRequest>({ provider: 'aws', region: '', profile: '' })

  const [sync, setSync] = useState<SyncInfo | null>(null)
  useEffect(() => {
    window.fuyplex.syncInfo().then(setSync, () => setSync(null))
  }, [])
  const refreshSync = (): void => {
    window.fuyplex.syncInfo().then(setSync, () => {})
  }

  const passProblem =
    format === 'fuyplex' && withSecrets && sections.includes('hosts')
      ? pass.length < MIN_PASS
        ? `The passphrase needs at least ${MIN_PASS} characters`
        : pass !== pass2
          ? 'The passphrases differ'
          : null
      : null

  const doExport = (toSync = false): void => {
    setExportMsg(null)
    const secrets = format === 'fuyplex' && withSecrets && sections.includes('hosts')
    window.fuyplex
      .exportBackup({ format, sections, passphrase: secrets ? pass : null, toSync })
      .then(
        (ok) => {
          if (toSync) refreshSync()
          if (!ok) return
          setPass('')
          setPass2('')
          setExportMsg({
            error: false,
            text:
              format === 'fuyplex'
                ? secrets
                  ? 'Exported. Keep the passphrase: without it the passwords in the file cannot be read.'
                  : 'Exported. Saved passwords were left out.'
                : 'Exported.'
          })
        },
        (e: unknown) =>
          setExportMsg({
            error: true,
            text:
              code(e) === 'WEAK_PASSPHRASE'
                ? `The passphrase needs at least ${MIN_PASS} characters`
                : 'Could not write the file'
          })
      )
  }

  const read = (source: ImportSource, cloudReq?: CloudRequest): void => {
    setImportMsg(null)
    setResult(null)
    setBusy(true)
    window.fuyplex.readImport(source, cloudReq).then(
      (p) => {
        setBusy(false)
        if (!p) return
        setPv(p)
        setTake(BACKUP_SECTIONS.filter((s) => (p.counts[s] ?? 0) > 0))
        setImportPass('')
        setKeepVault(false)
      },
      (e: unknown) => {
        setBusy(false)
        setPv(null)
        setImportMsg({
          error: true,
          text: code(e).startsWith('CLOUD:')
            ? code(e).slice(6)
            : (READ_ERRORS[code(e)] ??
              (source === 'putty'
                ? 'No PuTTY sessions were found on this PC'
                : 'The file could not be read'))
        })
      }
    )
  }

  const doImport = (): void => {
    if (!pv) return
    setBusy(true)
    setImportMsg(null)
    window.fuyplex
      .applyImport({
        token: pv.token,
        sections: take,
        duplicates: dup,
        passphrase: importPass || null,
        keepVault
      })
      .then(
        (r) => {
          setBusy(false)
          setPv(null)
          setResult(r)
          onImported(r)
          refreshSync()
        },
        (e: unknown) => {
          setBusy(false)
          const c = code(e)
          setImportMsg({
            error: true,
            text:
              c === 'BAD_PASSPHRASE'
                ? 'Wrong passphrase. Nothing was imported.'
                : c === 'IMPORT_EXPIRED'
                  ? 'This import waited too long: read the file again'
                  : (licenseMessage(c) ?? 'The import failed')
          })
        }
      )
  }

  const toggle = (list: BackupSection[], s: BackupSection, on: boolean): BackupSection[] =>
    on ? [...list, s] : list.filter((x) => x !== s)

  return (
    <div className="backup-pane">
      <h2 className="pane-title">Import / Export</h2>
      <p className="hint">
        Move your hosts and settings to another PC, keep a backup, or bring servers over from PuTTY,
        MobaXterm, mRemoteNG, WinSCP, FileZilla, Ansible, Windows Terminal, an SSH config or a
        spreadsheet.
      </p>

      <Section title="Export">
        <div role="radiogroup" aria-label="Export format" className="backup-formats">
          {FORMATS.map((f) => (
            <label key={f.id} className="check backup-format">
              <input
                type="radio"
                name="export-format"
                checked={format === f.id}
                onChange={() => setFormat(f.id)}
              />
              <span>
                {f.label}
                <span className="hint">{f.hint}</span>
              </span>
            </label>
          ))}
        </div>

        {format === 'fuyplex' && (
          <>
            <div className="backup-sections" aria-label="What to export">
              {BACKUP_SECTIONS.map((s) => (
                <label key={s} className="check">
                  <input
                    type="checkbox"
                    checked={sections.includes(s)}
                    onChange={(e) => setSections(toggle(sections, s, e.target.checked))}
                  />
                  {SECTION_LABELS[s]}
                </label>
              ))}
            </div>
            {sections.includes('hosts') && (
              <>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={withSecrets}
                    onChange={(e) => setWithSecrets(e.target.checked)}
                  />
                  Include saved passwords, encrypted with a passphrase
                </label>
                <p className="hint feature-hint">
                  Without this, passwords stay on this PC: Windows encrypts them for this account
                  only. With it, they are sealed with AES-256 and asked for when you import.
                </p>
                {withSecrets && (
                  <div className="backup-pass">
                    <input
                      className="field"
                      type="password"
                      aria-label="Passphrase"
                      placeholder={`Passphrase (at least ${MIN_PASS} characters)`}
                      autoComplete="new-password"
                      value={pass}
                      onChange={(e) => setPass(e.target.value)}
                    />
                    <input
                      className="field"
                      type="password"
                      aria-label="Repeat passphrase"
                      placeholder="Repeat passphrase"
                      autoComplete="new-password"
                      value={pass2}
                      onChange={(e) => setPass2(e.target.value)}
                    />
                  </div>
                )}
              </>
            )}
          </>
        )}
        <div className="backup-actions">
          <button
            className="primary"
            disabled={(format === 'fuyplex' && sections.length === 0) || passProblem !== null}
            onClick={() => doExport()}
          >
            Export…
          </button>
          {passProblem && pass !== '' && <span className="form-error">{passProblem}</span>}
          {exportMsg && (
            <span role="status" className={exportMsg.error ? 'form-error' : undefined}>
              {exportMsg.text}
            </span>
          )}
        </div>
      </Section>
      <Section title="Sync folder" attention={sync?.newerElsewhere === true}>
        <p className="hint">
          Use the same hosts on several computers without an account or a cloud of ours: pick a
          folder you already sync (OneDrive, Dropbox, Syncthing, a network share or a USB stick).
          Fuyplex saves one backup file there with what you chose under Export, and loads it on the
          other computer. Passwords go in only with a passphrase.
        </p>
        {sync?.folder ? (
          <>
            <p className="hint" aria-label="Sync folder">
              <code>{sync.folder}</code>
              {sync.modified
                ? ` · saved ${new Date(sync.modified).toLocaleString()}`
                : ' · nothing saved there yet'}
            </p>
            {sync.newerElsewhere && (
              <p className="field-warning" role="status">
                The file changed on another device after this one last saved or loaded it.
              </p>
            )}
            <div className="backup-actions">
              <button
                className="primary"
                disabled={format !== 'fuyplex' || sections.length === 0 || passProblem !== null}
                title={format !== 'fuyplex' ? 'Pick the Fuyplex backup format above' : undefined}
                onClick={() => doExport(true)}
              >
                Save to sync folder
              </button>
              <button disabled={busy || !sync.modified} onClick={() => read('sync')}>
                Load from sync folder
              </button>
              <button
                onClick={() => window.fuyplex.chooseSyncFolder().then((i) => i && setSync(i))}
              >
                Change folder…
              </button>
              <button onClick={() => window.fuyplex.forgetSyncFolder().then(setSync)}>
                Stop syncing
              </button>
            </div>
          </>
        ) : (
          <div className="backup-actions">
            <button onClick={() => window.fuyplex.chooseSyncFolder().then((i) => i && setSync(i))}>
              Choose sync folder…
            </button>
          </div>
        )}
      </Section>
      <Section
        title="Import"
        defaultOpen
        attention={pv !== null || result !== null || importMsg !== null}
      >
        <div className="backup-actions">
          <button disabled={busy} onClick={() => read('file')}>
            Choose file…
          </button>
          <button disabled={busy} onClick={() => read('sshConfig')}>
            From ~/.ssh/config
          </button>
          {window.fuyplex.platform === 'win32' && (
            <button disabled={busy} onClick={() => read('putty')}>
              PuTTY sessions on this PC
            </button>
          )}
        </div>
        <div className="backup-cloud" role="group" aria-label="From a cloud account">
          <select
            className="field"
            aria-label="Cloud provider"
            value={cloud.provider}
            onChange={(e) =>
              setCloud({ provider: e.target.value as CloudProvider, region: '', profile: '' })
            }
          >
            {CLOUD_PROVIDERS.map((c) => (
              <option key={c} value={c}>
                {CLOUD_NAMES[c]}
              </option>
            ))}
          </select>
          {cloud.provider === 'aws' && (
            <input
              className="field"
              aria-label="Region"
              placeholder="Region (default)"
              value={cloud.region ?? ''}
              onChange={(e) => setCloud({ ...cloud, region: e.target.value.trim() })}
            />
          )}
          {cloud.provider !== 'hetzner' && (
            <input
              className="field"
              aria-label={CLOUD_ACCOUNT[cloud.provider]}
              placeholder={`${CLOUD_ACCOUNT[cloud.provider]} (default)`}
              value={cloud.profile ?? ''}
              onChange={(e) => setCloud({ ...cloud, profile: e.target.value.trim() })}
            />
          )}
          <button disabled={busy} onClick={() => read('cloud', cloud)}>
            {busy ? 'Reading…' : 'Read servers'}
          </button>
        </div>
        <p className="hint">
          Running servers come from the provider&apos;s own command-line tool and its sign-in (aws,
          az, gcloud, doctl, hcloud): Fuyplex never sees or keeps cloud credentials. Public address
          when there is one; Windows servers come in as Remote Desktop hosts.
        </p>
        <p className="hint">
          Files: Fuyplex backup (.fuyplex), OpenSSH config, PuTTY .reg export, MobaXterm
          .mxtsessions or MobaXterm.ini, mRemoteNG confCons.xml, WinSCP.ini, FileZilla
          sitemanager.xml (SFTP sites), Remote Desktop .rdp, Ansible INI inventory, Windows Terminal
          settings.json, CSV with a header row (name, host, port, user, group, protocol). Passwords
          from other programs are never imported.
        </p>
        {importMsg && (
          <p role="alert" className={importMsg.error ? 'form-error' : 'hint'}>
            {importMsg.text}
          </p>
        )}

        {pv && (
          <section className="ws-card backup-preview" aria-label="Import preview">
            <div className="backup-preview-head">
              <strong>{pv.kind}</strong>
              {pv.created && (
                <span className="hint">made {new Date(pv.created).toLocaleString()}</span>
              )}
            </div>
            <div className="backup-sections" aria-label="What to import">
              {BACKUP_SECTIONS.filter((s) => (pv.counts[s] ?? 0) > 0).map((s) => (
                <label key={s} className="check">
                  <input
                    type="checkbox"
                    checked={take.includes(s)}
                    onChange={(e) => setTake(toggle(take, s, e.target.checked))}
                  />
                  {SECTION_LABELS[s]}
                  {s !== 'settings' && ` (${pv.counts[s]})`}
                </label>
              ))}
            </div>
            {pv.duplicates > 0 && take.includes('hosts') && (
              <div role="radiogroup" aria-label="Hosts already saved">
                <p className="hint">
                  {pv.duplicates} host(s) are already saved here (same address, port and user).
                </p>
                <label className="check">
                  <input
                    type="radio"
                    name="dup"
                    checked={dup === 'update'}
                    onChange={() => setDup('update')}
                  />
                  Update them from the file
                </label>
                <label className="check">
                  <input
                    type="radio"
                    name="dup"
                    checked={dup === 'skip'}
                    onChange={() => setDup('skip')}
                  />
                  Keep them as they are
                </label>
              </div>
            )}
            {pv.hasSecrets && take.includes('hosts') && (
              <label>
                Passphrase for the saved passwords
                <input
                  className="field"
                  type="password"
                  aria-label="Backup passphrase"
                  placeholder="Leave empty to import without passwords"
                  autoComplete="off"
                  value={importPass}
                  onChange={(e) => setImportPass(e.target.value)}
                />
              </label>
            )}
            {pv.vaultRefs > 0 && take.includes('hosts') && (
              <label className="check">
                <input
                  type="checkbox"
                  checked={keepVault}
                  onChange={(e) => setKeepVault(e.target.checked)}
                />
                Keep the password-manager entries ({pv.vaultRefs}): only for your own backup. On
                connect, Fuyplex fetches that entry&apos;s password and sends it to the server named
                in this file.
              </label>
            )}
            {pv.warnings.length > 0 && (
              <ul className="backup-warnings">
                {pv.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            )}
            <p className="hint">
              Nothing is deleted: new items are added. A copy of your current data is kept first.
            </p>
            <div className="backup-actions">
              <button className="primary" disabled={busy || take.length === 0} onClick={doImport}>
                Import
              </button>
              <button disabled={busy} onClick={() => setPv(null)}>
                Cancel
              </button>
            </div>
          </section>
        )}

        {result && (
          <section className="ws-card" role="status" aria-label="Import result">
            <strong>
              Imported: {result.added} added, {result.updated} updated, {result.skipped} skipped
              {result.settingsChanged ? '; settings applied' : ''}
              {result.keybindingsChanged ? '; shortcuts applied' : ''}
            </strong>
            {result.warnings.length > 0 && (
              <ul className="backup-warnings">
                {result.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            )}
            <p className="hint">
              Your data before the import: <code>{result.backupDir}</code>
            </p>
          </section>
        )}
      </Section>
    </div>
  )
}
