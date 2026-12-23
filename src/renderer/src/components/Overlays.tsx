import { useMemo } from 'react'
import type { ContainerTarget } from '../../../shared/containers'
import AuthDialog from './AuthDialog'
import CommandPalette, { type PaletteChoice } from './CommandPalette'
import ConfirmDialog from './ConfirmDialog'
import HostEditor from './HostEditor'
import { panesFor } from './settings/panes'
import HostKeyDialog from './HostKeyDialog'
import SettingsWindow from './settings/SettingsWindow'
import type { Settings, ShellInfo } from '../../../shared/types'
import type { ListenerConnection } from '../../../shared/ipc'
import type { Snapshot } from '../../../shared/snapshot'
import type { Overlays as OverlayState } from '../useOverlays'
import type { FoundLine } from '../useWorkspace'
import type { OpenWhere } from '../openWhere'
import FindAllDialog from './FindAllDialog'
import TerminalsDialog from './TerminalsDialog'
import ListenersDialog from './ListenersDialog'
import AiDialog from './AiDialog'
import type { AgentPane } from './AgentPanel'
import TunnelsDialog from './TunnelsDialog'
import TimelineDialog from './TimelineDialog'
import Welcome from './Welcome'
import type { Action } from '../keys/keybindings'

interface Props {
  ui: OverlayState
  settings: Settings
  bindings: Record<string, Action>
  onSettingsSaved(s: Settings): void
  /** Apply the merged keymap returned by saveKeybindings. */
  onBindingsSaved(b: Record<string, Action>): void
  onChoose(c: PaletteChoice, where: OpenWhere): void
  /** Current tabs as a snapshot, and opening one (Settings > Workspaces). */
  layouts: { take(): Snapshot; open(s: Snapshot): void }
  finder: { search(q: string): FoundLine[]; reveal(f: FoundLine, len: number): void }
  /** "More terminals": open one, and keep the app's list fresh. */
  terminals: {
    open(id: string): void
    openContainer(t: ContainerTarget): void
    setShells(s: ShellInfo[]): void
  }
  /** Open a caught reverse shell as a tab. */
  onAttachShell(c: ListenerConnection): void
  /** Types text into the focused terminal (AI suggestion). */
  onInsert(text: string): void
  /** The focused terminal, for agent steps. */
  agentPane(): AgentPane | null
}

/** Renders every open modal; only the top-most is active (prompt > confirm > editor > palette). */
export default function Overlays({
  ui,
  settings,
  bindings,
  onSettingsSaved,
  onBindingsSaved,
  onChoose,
  layouts,
  finder,
  terminals,
  onAttachShell,
  onInsert,
  agentPane
}: Props): React.JSX.Element {
  const { prompts } = ui
  const cur = prompts.current
  const top = prompts.current
    ? 'prompt'
    : ui.confirmDelete
      ? 'confirm'
      : ui.editor !== undefined
        ? 'editor'
        : ui.settingsOpen
          ? 'settings'
          : ui.welcome
            ? 'welcome'
            : ui.terminals
              ? 'terminals'
              : ui.listeners
                ? 'listeners'
                : ui.ai
                  ? 'ai'
                  : ui.tunnels
                    ? 'tunnels'
                    : ui.timeline
                      ? 'timeline'
                      : ui.findAll
                        ? 'findAll'
                        : 'palette'

  const panes = useMemo(() => panesFor(settings), [settings])
  const finishWelcome = (): void => {
    ui.closeWelcome()
    void window.fuyplex.welcomeDone()
  }

  return (
    <>
      {ui.welcome && (
        <Welcome
          active={top === 'welcome'}
          settings={settings}
          onSettingsSaved={onSettingsSaved}
          onOpenSettings={(pane) => {
            finishWelcome()
            ui.openSettings(pane)
          }}
          onTour={() => {
            finishWelcome()
            ui.startTour()
          }}
          onSkip={finishWelcome}
        />
      )}
      {ui.timeline && <TimelineDialog active={top === 'timeline'} onClose={ui.closeTimeline} />}
      {ui.tunnels && settings.tunnelsEnabled && (
        <TunnelsDialog active={top === 'tunnels'} onClose={ui.closeTunnels} />
      )}
      {ui.ai && (
        <AiDialog
          active={top === 'ai'}
          selection={ui.ai.selection}
          shell={ui.ai.shell}
          onClose={ui.closeAi}
          onInsert={onInsert}
          pane={agentPane}
          production={ui.ai.production && settings.productionGuard}
          confirmRisky={settings.agentConfirmRisky}
        />
      )}
      {ui.listeners && (
        <ListenersDialog
          active={top === 'listeners'}
          onClose={ui.closeListeners}
          onAttach={(c) => {
            ui.closeListeners()
            onAttachShell(c)
          }}
        />
      )}
      {ui.terminals && (
        <TerminalsDialog
          active={top === 'terminals'}
          onClose={ui.closeTerminals}
          onOpen={terminals.open}
          onOpenContainer={settings.containersEnabled ? terminals.openContainer : null}
          onShells={terminals.setShells}
          onInstall={(s) =>
            layouts.open({
              version: 1,
              tabs: [
                {
                  title: `Install ${s.label}`,
                  userTitle: true,
                  root: { kind: 'leaf', id: 'install' },
                  focused: 'install'
                }
              ],
              active: 0,
              panes: { install: { spec: { kind: 'local', shell: 'powershell' }, typed: s.command } }
            })
          }
        />
      )}
      {ui.findAll && (
        <FindAllDialog
          active={top === 'findAll'}
          search={finder.search}
          onPick={(f, len) => {
            ui.closeFindAll()
            finder.reveal(f, len)
          }}
          onClose={ui.closeFindAll}
        />
      )}
      {ui.palette && (
        <CommandPalette
          hosts={ui.hosts}
          snippets={ui.snippets}
          workspaces={settings.workspacesEnabled ? ui.workspaces : []}
          panes={panes}
          bindings={bindings}
          features={settings}
          openIn={settings.hostOpenIn}
          active={top === 'palette'}
          onChoose={(c, where) => {
            ui.closePalette()
            onChoose(c, where)
          }}
          onClose={ui.closePalette}
        />
      )}
      {ui.editor !== undefined && (
        <HostEditor
          key={ui.editor?.id ?? 'new'}
          host={ui.editor}
          groups={ui.groups}
          hosts={ui.hosts}
          bindings={bindings}
          features={settings}
          active={top === 'editor'}
          onSaved={() => {
            ui.closeEditor()
            void ui.refreshHosts()
          }}
          onCancel={ui.closeEditor}
        />
      )}
      {ui.settingsOpen && (
        <SettingsWindow
          initialPane={ui.settingsPane}
          initialEntry={ui.settingsEntry}
          layouts={layouts}
          onWorkspacesChanged={ui.refreshWorkspaces}
          onHostsChanged={() => void ui.refreshHosts()}
          settings={settings}
          bindings={bindings}
          active={top === 'settings'}
          onSaved={onSettingsSaved}
          onBindingsSaved={onBindingsSaved}
          onSnippetsChanged={ui.refreshSnippets}
          onClose={ui.closeSettings}
        />
      )}
      {ui.confirmDelete && (
        <ConfirmDialog
          active={top === 'confirm'}
          message={`Delete ${ui.confirmDelete.name}?`}
          confirmLabel="Delete"
          onCancel={() => ui.askDelete(null)}
          onConfirm={() => {
            const h = ui.confirmDelete
            ui.askDelete(null)
            if (h)
              void window.fuyplex
                .removeHost(h.id)
                .catch((err: unknown) => console.error('removeHost failed', err))
                .then(ui.refreshHosts)
          }}
        />
      )}
      {cur?.kind === 'hostKey' && (
        <HostKeyDialog
          key={cur.req.requestId}
          req={cur.req}
          active
          onAnswer={(accept) => prompts.answerHostKey(cur.req.requestId, accept)}
        />
      )}
      {cur?.kind === 'auth' && (
        <AuthDialog
          key={cur.req.requestId}
          req={cur.req}
          active
          onAnswer={(value) => prompts.answerAuth(cur.req.requestId, value)}
        />
      )}
    </>
  )
}
