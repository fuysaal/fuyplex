import { useEffect, useState } from 'react'
import Dialog from './Dialog'
import Logo from './Logo'
import type { Settings, ShellInfo } from '../../../shared/types'

interface Props {
  active: boolean
  settings: Settings
  onSettingsSaved(s: Settings): void
  /** Close and open Settings at a pane (import, master password). */
  onOpenSettings(pane: string): void
  onTour(): void
  onSkip(): void
}

/**
 * First start: what Fuyplex is, three things worth setting up, and the choice between
 * a short guided tour and getting straight to work. Every choice here can be changed
 * later in Settings, and the tour can be started again from Settings > About.
 */
export default function Welcome({
  active,
  settings,
  onSettingsSaved,
  onOpenSettings,
  onTour,
  onSkip
}: Props): React.JSX.Element {
  const [shells, setShells] = useState<ShellInfo[]>([])
  const [saved, setSaved] = useState(false)
  useEffect(() => {
    void window.fuyplex.listShells().then(setShells, () => setShells([]))
  }, [])

  const pickShell = (id: string): void => {
    void window.fuyplex.saveSettings({ ...settings, shell: id || null }).then(
      (s) => {
        onSettingsSaved(s)
        setSaved(true)
      },
      () => setSaved(false)
    )
  }

  return (
    <Dialog active={active} label="Welcome to Fuyplex" className="welcome" onEscape={onSkip}>
      <div className="welcome-head">
        <Logo size={40} />
        <div>
          <h2 className="dialog-title">Welcome to Fuyplex</h2>
          <p className="dialog-text">
            Terminals, SSH, SFTP and remote desktop in one window. Set up the basics now or any time
            later in Settings.
          </p>
        </div>
      </div>

      <ol className="welcome-steps">
        <li>
          <span className="welcome-num">1</span>
          <div>
            <label>
              Your default terminal
              <select
                className="field"
                value={settings.shell ?? ''}
                onChange={(e) => pickShell(e.target.value)}
              >
                <option value="">Automatic (PowerShell 7 if installed)</option>
                {shells.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
            {saved && (
              <p className="hint" role="status">
                Saved. New tabs open with it.
              </p>
            )}
          </div>
        </li>
        <li>
          <span className="welcome-num">2</span>
          <div>
            <p className="welcome-step-title">Bring your servers</p>
            <p className="hint">From PuTTY, MobaXterm, an SSH config file or a CSV list.</p>
            <button type="button" onClick={() => onOpenSettings('Import / Export')}>
              Import hosts…
            </button>
          </div>
        </li>
        <li>
          <span className="welcome-num">3</span>
          <div>
            <p className="welcome-step-title">Protect saved passwords</p>
            <p className="hint">
              Saved passwords are encrypted for your Windows account. A master password adds a
              second lock, and Fuyplex can lock itself while you are away.
            </p>
            <button type="button" onClick={() => onOpenSettings('Security')}>
              Set a master password…
            </button>
          </div>
        </li>
      </ol>

      <div className="dialog-actions">
        <button type="button" onClick={onSkip}>
          Skip
        </button>
        <button type="button" className="primary" data-autofocus onClick={onTour}>
          Show me around
        </button>
      </div>
      <p className="hint welcome-foot">
        The tour takes about a minute and moves on as you try each step. Start it again any time
        from Settings &gt; About.
      </p>
    </Dialog>
  )
}
