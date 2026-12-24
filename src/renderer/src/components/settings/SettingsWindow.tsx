import { useCallback, useEffect, useRef, useState } from 'react'
import ConfirmDialog from '../ConfirmDialog'
import { DEFAULT_SETTINGS } from '../../../../shared/settingsDefaults'
import Dialog from '../Dialog'
import { isRecording } from '../../modal'
import {
  ArrowDownIcon,
  FolderIcon,
  InfoIcon,
  RefreshIcon,
  ServerIcon,
  KeyIcon,
  KeyboardIcon,
  PaletteIcon,
  SlidersIcon,
  TerminalIcon
} from '../Icons'
import SnippetsPane from './SnippetsPane'
import { searchSettings, type SettingsEntry } from './searchIndex'
import { riskyPanes } from './risks'
import AboutPane from './AboutPane'
import UpdatePane from './UpdatePane'
import AppearancePane from './AppearancePane'
import GeneralPane from './GeneralPane'
import { revealSetting } from './revealSetting'
import PromptPane from './PromptPane'
import ConnectionsPane from './ConnectionsPane'
import FeaturesPane from './FeaturesPane'
import SecurityPane from './SecurityPane'
import { PolicyContext, usePolicySummary } from '../../policy'
import WorkspacesPane from './WorkspacesPane'
import KeysPane from './KeysPane'
import BackupPane from './BackupPane'
import { mergeBindings } from '../../keys/keybindings'
import type { ImportResult } from '../../../../shared/backup'
import type { Snapshot } from '../../../../shared/snapshot'
import ShortcutsPane, { type PaneHandlers } from './ShortcutsPane'
import { toDraft, toSettings, validateDraft, type Draft } from './draft'
import type { Settings } from '../../../../shared/types'
import type { Action } from '../../keys/keybindings'

import { PANES, panesFor, type Pane } from './panes'
interface Props {
  settings: Settings
  bindings: Record<string, Action>
  active: boolean
  onSaved(s: Settings): void
  onBindingsSaved(b: Record<string, Action>): void
  onSnippetsChanged(): void
  onClose(): void
  layouts: { take(): Snapshot; open(s: Snapshot): void }
  onWorkspacesChanged(): void
  onHostsChanged(): void
  /** Section to show first (null: General). */
  initialPane?: string | null
  /** Setting to scroll to and mark there. */
  initialEntry?: SettingsEntry | null
}

const PANE_ICONS: Record<Pane, (p: { size?: number }) => React.JSX.Element> = {
  General: SlidersIcon,
  Appearance: PaletteIcon,
  Prompt: TerminalIcon,
  Connections: ServerIcon,
  Features: SlidersIcon,
  Security: KeyIcon,
  Shortcuts: KeyboardIcon,
  Snippets: TerminalIcon,
  Workspaces: FolderIcon,
  'SSH keys': KeyIcon,
  'Import / Export': ArrowDownIcon,
  Update: RefreshIcon,
  About: InfoIcon
}
/** The side list in three short groups, so thirteen entries read as three. */
const NAV_GROUPS: ReadonlyArray<{ label: string; panes: readonly Pane[] }> = [
  { label: 'Terminal', panes: ['General', 'Appearance', 'Prompt', 'Shortcuts', 'Snippets'] },
  { label: 'Connections', panes: ['Connections', 'SSH keys', 'Workspaces', 'Import / Export'] },
  { label: 'Fuyplex', panes: ['Features', 'Security', 'Update', 'About'] }
]
/** Panes edited as a draft and saved with the Save button. */
const DRAFT_PANES: readonly Pane[] = [
  'General',
  'Appearance',
  'Prompt',
  'Connections',
  'Features',
  'Security'
]

export default function SettingsWindow({
  settings,
  bindings,
  active,
  onSaved,
  onBindingsSaved,
  onSnippetsChanged,
  onClose,
  layouts,
  onWorkspacesChanged,
  onHostsChanged,
  initialPane,
  initialEntry = null
}: Props): React.JSX.Element {
  const policy = usePolicySummary()
  const [pane, setPane] = useState<Pane>(() =>
    PANES.includes(initialPane as Pane) ? (initialPane as Pane) : 'General'
  )
  const [draft, setDraft] = useState<Draft>(() => toDraft(settings))
  const [status, setStatus] = useState<{ error: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirmReset, setConfirmReset] = useState(false)
  const [confirmDefaults, setConfirmDefaults] = useState(false)
  const [query, setQuery] = useState('')
  const [hit, setHit] = useState(0)
  /** A setting chosen in the search: its pane opens, then it is scrolled to and marked. */
  const [target, setTarget] = useState<SettingsEntry | null>(initialEntry)
  const paneRef = useRef<HTMLDivElement>(null)
  const visiblePanes = panesFor(settings)
  const risky = riskyPanes(draft)
  const results = searchSettings(query, draft).filter((e) => visiblePanes.includes(e.pane as Pane))
  const choose = (e: SettingsEntry): void => {
    setQuery('')
    setHit(0)
    setPane(e.pane as Pane)
    setTarget(e)
  }
  useEffect(() => {
    if (!target) return
    const root = paneRef.current
    // After the pane has rendered: the smallest element that shows the label.
    const t = setTimeout(() => {
      // Done with it also when the label is not there: it must not jump there later.
      setTarget(null)
      if (!root) return
      const els = [...root.querySelectorAll<HTMLElement>('label, h2, h3, button, p, span, dt')]
      const el = els
        .filter((x) => (x.textContent ?? '').replace(/\s+/g, ' ').includes(target.text))
        .sort((a, b) => (a.textContent ?? '').length - (b.textContent ?? '').length)[0]
      if (!el) return
      const show = (): void => {
        el.scrollIntoView({ block: 'center', behavior: 'smooth' })
        el.classList.remove('search-hit')
        void el.offsetWidth
        el.classList.add('search-hit')
        el.querySelector<HTMLElement>('input, select, button')?.focus({ preventScroll: true })
        setTimeout(() => el.classList.remove('search-hit'), 2200)
      }
      // A setting in a folded section: unfold it first, then scroll once it has room.
      if (revealSetting(el)) setTimeout(show, 320)
      else show()
    }, 30)
    return () => clearTimeout(t)
  }, [target, pane])
  const paneHandlers = useRef<PaneHandlers | null>(null)
  const register = useCallback((h: PaneHandlers | null) => {
    paneHandlers.current = h
  }, [])

  // Saved in another window meanwhile: take its values for everything not edited here.
  const base = useRef(settings)
  useEffect(() => {
    if (base.current === settings) return
    const old = toDraft(base.current)
    const next = toDraft(settings)
    base.current = settings
    setDraft((d) => {
      const same = (k: keyof Draft): boolean => JSON.stringify(d[k]) === JSON.stringify(old[k])
      const edited = (Object.keys(d) as (keyof Draft)[]).filter((k) => !same(k))
      return { ...next, ...Object.fromEntries(edited.map((k) => [k, d[k]])) }
    })
  }, [settings])

  const edit = (d: Draft): void => {
    setDraft(d)
    setStatus(null)
  }

  const onImported = (r: ImportResult): void => {
    onHostsChanged()
    onSnippetsChanged()
    onWorkspacesChanged()
    if (r.settingsChanged)
      void window.fuyplex.getSettings().then((s) => {
        setDraft(toDraft(s))
        onSaved(s)
      })
    if (r.keybindingsChanged)
      void window.fuyplex.getKeybindings().then((u) => onBindingsSaved(mergeBindings(u)))
  }

  const save = (): void => {
    const problem = validateDraft(draft)
    if (problem) return setStatus({ error: true, text: problem })
    setBusy(true)
    window.fuyplex.saveSettings(toSettings(draft)).then(
      (saved) => {
        setBusy(false)
        setStatus({ error: false, text: 'Saved' })
        onSaved(saved)
      },
      (err: unknown) => {
        setBusy(false)
        setStatus({
          error: true,
          text:
            err instanceof Error && err.message === 'SHELL_NOT_FOUND'
              ? 'Shell not found'
              : 'Could not save'
        })
      }
    )
  }

  return (
    <PolicyContext.Provider value={policy}>
      <Dialog
        active={active && !confirmReset && !confirmDefaults}
        label="Settings"
        className="settings-window"
        // While recording, Esc only cancels the recording.
        onEscape={() => {
          if (isRecording() || paneHandlers.current?.escape()) return
          // Esc clears a search first, then closes Settings.
          if (query) return setQuery('')
          onClose()
        }}
      >
        <nav className="settings-nav" aria-label="Settings sections">
          <input
            className="field settings-search"
            type="search"
            data-autofocus
            placeholder="Search settings"
            aria-label="Search settings"
            spellCheck={false}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setHit(0)
            }}
            onKeyDown={(e) => {
              if (!query) return
              if (e.key === 'ArrowDown') {
                e.preventDefault()
                setHit((h) => Math.min(h + 1, results.length - 1))
              } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                setHit((h) => Math.max(h - 1, 0))
              } else if (e.key === 'Enter' && results[hit]) {
                e.preventDefault()
                choose(results[hit])
              }
            }}
          />
          {query ? (
            <div className="settings-results" role="listbox" aria-label="Search results">
              {results.length === 0 && <p className="hint">No setting matches.</p>}
              {results.slice(0, 40).map((e, i) => (
                <button
                  key={e.pane + e.text}
                  type="button"
                  role="option"
                  aria-selected={i === hit}
                  className={i === hit ? 'hit' : ''}
                  onMouseEnter={() => setHit(i)}
                  onClick={() => choose(e)}
                >
                  <span className="result-text">{e.text}</span>
                  <span className="result-pane">{e.pane}</span>
                </button>
              ))}
            </div>
          ) : (
            NAV_GROUPS.map((g) => {
              const items = g.panes.filter((p) => visiblePanes.includes(p))
              if (items.length === 0) return null
              return (
                <div key={g.label} className="settings-nav-group" role="group" aria-label={g.label}>
                  <div className="settings-nav-heading" aria-hidden="true">
                    {g.label}
                  </div>
                  {items.map((p) => {
                    const Icon = PANE_ICONS[p]
                    return (
                      <button
                        key={p}
                        type="button"
                        className={p === pane ? 'active' : ''}
                        aria-current={p === pane ? 'page' : undefined}
                        onClick={() => setPane(p)}
                      >
                        <Icon size={15} />
                        {p}
                        {risky.has(p) && (
                          <span
                            className="nav-risk-dot"
                            role="img"
                            aria-label={`${risky.get(p)} setting${risky.get(p) === 1 ? '' : 's'} here lower security`}
                            title={`${risky.get(p)} setting${risky.get(p) === 1 ? '' : 's'} here lower security`}
                          />
                        )}
                      </button>
                    )
                  })}
                </div>
              )
            })
          )}
          <button type="button" className="settings-close" onClick={onClose}>
            Close
          </button>
        </nav>
        <div className="settings-content">
          <div className="settings-pane" ref={paneRef}>
            {policy.managed.length > 0 && (
              <p className="policy-banner" role="note">
                Some settings are managed by your organization.
              </p>
            )}
            {pane === 'General' && <GeneralPane draft={draft} onChange={edit} />}
            {pane === 'Appearance' && <AppearancePane draft={draft} onChange={edit} />}
            {pane === 'Prompt' && <PromptPane draft={draft} onChange={edit} />}
            {pane === 'Connections' && <ConnectionsPane draft={draft} onChange={edit} />}
            {pane === 'Features' && <FeaturesPane draft={draft} onChange={edit} />}
            {pane === 'Security' && <SecurityPane draft={draft} onChange={edit} />}
            {pane === 'Workspaces' && (
              <WorkspacesPane
                take={layouts.take}
                open={(s) => {
                  layouts.open(s)
                  onClose()
                }}
                onChanged={onWorkspacesChanged}
              />
            )}
            {pane === 'SSH keys' && <KeysPane />}
            {pane === 'Shortcuts' && (
              <ShortcutsPane
                bindings={bindings}
                onBindingsSaved={onBindingsSaved}
                onAskResetAll={() => setConfirmReset(true)}
                register={register}
              />
            )}
            {pane === 'Snippets' && <SnippetsPane onChanged={onSnippetsChanged} />}
            {pane === 'Import / Export' && <BackupPane onImported={onImported} />}
            {pane === 'Update' && <UpdatePane />}
            {pane === 'About' && <AboutPane />}
          </div>
          {DRAFT_PANES.includes(pane) && (
            <div className="settings-footer">
              <button
                type="button"
                className="settings-reset"
                disabled={busy}
                onClick={() => setConfirmDefaults(true)}
              >
                Reset to defaults…
              </button>
              {status && (
                <span className={status.error ? 'form-error' : 'form-ok'} role="status">
                  {status.text}
                </span>
              )}
              <button type="button" className="primary" disabled={busy} onClick={save}>
                Save
              </button>
            </div>
          )}
        </div>
      </Dialog>
      {confirmDefaults && (
        <ConfirmDialog
          active={active}
          message="Put every setting in General, Appearance, Prompt, Connections, Features and Security back to its default? Hosts, passwords, the master password, snippets, workspaces, shortcuts and logs are kept. Nothing changes until you press Save."
          confirmLabel="Load defaults"
          onCancel={() => setConfirmDefaults(false)}
          onConfirm={() => {
            setConfirmDefaults(false)
            setDraft(toDraft(DEFAULT_SETTINGS))
            setStatus({ error: false, text: 'Defaults loaded — press Save to apply.' })
          }}
        />
      )}
      {confirmReset && (
        <ConfirmDialog
          active={active}
          message="Reset all shortcuts to their defaults?"
          confirmLabel="Reset all"
          onCancel={() => setConfirmReset(false)}
          onConfirm={() => {
            setConfirmReset(false)
            paneHandlers.current?.resetAll()
          }}
        />
      )}
    </PolicyContext.Provider>
  )
}
