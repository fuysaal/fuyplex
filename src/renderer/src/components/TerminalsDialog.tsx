import { useEffect, useState } from 'react'
import Dialog from './Dialog'
import ContainersSection from './ContainersSection'
import type { ContainerTarget } from '../../../shared/containers'
import { INSTALLABLE_SHELLS, groupShells, type InstallableShell } from '../../../shared/shells'
import type { ShellInfo } from '../../../shared/types'

interface Props {
  active: boolean
  onOpen(id: string): void
  /** Opens a shell in a container or pod in a new tab; null: containers are switched off. */
  onOpenContainer: ((t: ContainerTarget) => void) | null
  /** Opens a PowerShell tab that runs the install command. */
  onInstall(s: InstallableShell): void
  onClose(): void
  /** Called with the fresh list after a refresh. */
  onShells(s: ShellInfo[]): void
}

/** "More terminals": what is installed, and what can be installed with one click. */
export default function TerminalsDialog({
  active,
  onOpen,
  onOpenContainer,
  onInstall,
  onClose,
  onShells
}: Props): React.JSX.Element {
  const [shells, setShells] = useState<ShellInfo[] | null>(null)
  const refresh = (): void => {
    window.fuyplex.listShells().then(
      (s) => {
        setShells(s)
        onShells(s)
      },
      () => setShells([])
    )
  }
  useEffect(refresh, []) // eslint-disable-line react-hooks/exhaustive-deps

  const have = new Set((shells ?? []).map((s) => s.id))
  // The install commands use winget and wsl.exe: Windows only.
  const missing =
    window.fuyplex.platform === 'win32' ? INSTALLABLE_SHELLS.filter((s) => !have.has(s.id)) : []

  return (
    <Dialog active={active} label="Terminals" className="terminals-dialog" onEscape={onClose}>
      <div className="terminals-head">
        <h2 className="pane-title">Terminals</h2>
        <button onClick={refresh}>Refresh</button>
      </div>
      {shells === null && <p className="hint">Looking for terminals…</p>}
      {shells !== null && (
        <>
          <h3 className="pane-subtitle">On this PC</h3>
          {groupShells(shells).map(([g, list]) => (
            <section key={g} className="terminals-group" aria-label={g}>
              <div className="terminals-group-name">{g}</div>
              {list.map((s) => (
                <div key={s.id} className="terminals-row">
                  <span className="terminals-label">{s.label}</span>
                  <button
                    aria-label={`Open ${s.label}`}
                    onClick={() => {
                      onClose()
                      onOpen(s.id)
                    }}
                  >
                    Open
                  </button>
                </div>
              ))}
            </section>
          ))}
          {missing.length > 0 && (
            <>
              <h3 className="pane-subtitle">Not installed</h3>
              <p className="hint">
                Install opens a PowerShell tab with the command typed in but not started: read it,
                then press Enter to run it (or Esc to clear it). Packages come from winget,
                Microsoft&apos;s package manager. Press Refresh when it finishes.
              </p>
              {missing.map((s) => (
                <div key={s.id} className="terminals-row terminals-missing">
                  <span className="terminals-label">
                    {s.label}
                    <span className="hint">{s.about}</span>
                    <code>{s.command}</code>
                  </span>
                  <span className="terminals-buttons">
                    <button
                      aria-label={`Copy the install command for ${s.label}`}
                      onClick={() => void navigator.clipboard.writeText(s.command)}
                    >
                      Copy
                    </button>
                    <button
                      aria-label={`Install ${s.label}`}
                      onClick={() => {
                        onClose()
                        onInstall(s)
                      }}
                    >
                      Install…
                    </button>
                  </span>
                </div>
              ))}
            </>
          )}
          {onOpenContainer && (
            <ContainersSection
              onOpen={(t) => {
                onClose()
                onOpenContainer(t)
              }}
            />
          )}
          <p className="hint">
            Developer PowerShell and Developer Command Prompt appear when Visual Studio or its Build
            Tools are installed; Cmder when CMDER_ROOT is set.
          </p>
        </>
      )}
      <div className="dialog-actions">
        <button className="primary" onClick={onClose}>
          Done
        </button>
      </div>
    </Dialog>
  )
}
