import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import Dialog from './Dialog'
import type { Workspace } from '../../../shared/snapshot'
import type { ContainerLists } from '../../../shared/containers'
import type { Host, Snippet } from '../../../shared/types'
import type { Action } from '../../../shared/actions'
import { openWhere, type HostOpenIn, type OpenWhere } from '../openWhere'
import { chordLabel } from '../keys/chordLabel'
import { ctrlHeld } from '../keys/keybindings'
import { readUsage } from '../hostUsage'
import {
  ContainerIcon,
  KeyboardIcon,
  MonitorIcon,
  SearchIcon,
  ServerIcon,
  SlidersIcon,
  TerminalIcon
} from './Icons'
import type { FeatureSettings } from '../../../shared/featureSwitches'
import type { SettingsView } from './settings/searchIndex'
import {
  buildRows,
  initialIndex,
  parseSlash,
  slashOn,
  type PaletteChoice,
  type Row,
  type SlashId
} from './paletteRows'

export type { PaletteChoice }

interface Props {
  hosts: Host[]
  snippets: Snippet[]
  /** Saved workspaces (empty when the feature is off). */
  workspaces?: Workspace[]
  /** Settings sections that can be opened. */
  panes: readonly string[]
  /** chord → action, for the shortcut shown next to each command. */
  bindings: Record<string, Action>
  /** Which features are on; the others offer nothing here. */
  features: FeatureSettings & SettingsView
  /** Where Enter opens a row; Ctrl+Enter does the other one. */
  openIn: HostOpenIn
  active: boolean
  onChoose(c: PaletteChoice, where: OpenWhere): void
  onClose(): void
}

function RowIcon({ choice }: { choice: PaletteChoice }): React.JSX.Element {
  if ('fill' in choice) return <SearchIcon size={14} />
  if ('container' in choice) return <ContainerIcon size={14} />
  if ('settings' in choice) return <SlidersIcon size={14} />
  if ('snippet' in choice) return <TerminalIcon size={14} />
  if ('action' in choice) return <KeyboardIcon size={14} />
  if ('host' in choice && choice.host.protocol === 'rdp') return <MonitorIcon size={14} />
  return <ServerIcon size={14} />
}

type Engine = 'docker' | 'k8s'
const FAILED = 'The list could not be read.'

/** Why a container list is empty: still reading, not installed, stopped, or none running. */
function containerNote(kind: Engine, l: ContainerLists[Engine] | null, searched: boolean): string {
  if (l === null) return kind === 'docker' ? 'Looking for containers…' : 'Looking for pods…'
  if (!l.installed)
    return kind === 'docker' ? 'Neither docker nor podman was found.' : 'kubectl was not found.'
  if (l.error) return l.error
  if (searched && l.items.length > 0) return 'No match.'
  return kind === 'docker' ? 'No running containers.' : 'No running pods.'
}

const HINTS: ReadonlyArray<{ id: SlashId; text: string }> = [
  { id: 'help', text: 'everything' },
  { id: 'hosts', text: 'all hosts' },
  { id: 'docker', text: 'containers' },
  { id: 'snippets', text: 'commands' }
]

export default function CommandPalette({
  hosts,
  snippets,
  workspaces = [],
  panes,
  bindings,
  features,
  openIn,
  active,
  onChoose,
  onClose
}: Props): React.JSX.Element {
  const [query, setQuery] = useState('')
  /** The row moved to, by key: a list that arrives late must not change the choice. */
  const [moved, setMoved] = useState<string | null>(null)
  const [docker, setDocker] = useState<ContainerLists['docker'] | null>(null)
  const [k8s, setK8s] = useState<ContainerLists['k8s'] | null>(null)
  const [usage] = useState(readUsage)
  const [now] = useState(() => Date.now())
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)

  // Read at once, so a container's name is known by the time it is typed.
  const containers = features.containersEnabled
  useEffect(() => {
    if (!containers) return
    let live = true
    window.fuyplex.containersList(null, 'docker').then(
      (l) => live && setDocker(l.docker),
      () => live && setDocker({ installed: true, error: FAILED, items: [], engine: 'docker' })
    )
    return () => {
      live = false
    }
  }, [containers])
  // Pods are asked for on /k8s only: the cluster may be remote and want a sign-in.
  const slash = parseSlash(query)?.id ?? null
  const mode = slash && slashOn(slash, features) ? slash : null
  const wantPods = mode === 'k8s'
  useEffect(() => {
    if (!wantPods) return
    let live = true
    window.fuyplex.containersList(null, 'k8s').then(
      (l) => live && setK8s(l.k8s),
      () =>
        live && setK8s({ installed: true, error: FAILED, items: [], contexts: [], context: null })
    )
    return () => {
      live = false
    }
  }, [wantPods])

  const rows = useMemo(
    () =>
      buildRows(query, {
        hosts,
        snippets,
        workspaces,
        bindings,
        docker,
        k8s,
        usage,
        panes,
        features,
        now
      }),
    [query, hosts, snippets, workspaces, bindings, docker, k8s, usage, panes, features, now]
  )
  const at = moved === null ? -1 : rows.findIndex((r) => r.key === moved)
  const sel = at >= 0 ? at : initialIndex(query, rows)

  const search = (text: string): void => {
    setQuery(text)
    setMoved(null)
    list.current?.scrollTo({ top: 0 })
  }
  const run = (row: Row, where: OpenWhere): void => {
    if ('fill' in row.choice) {
      search(row.choice.fill)
      input.current?.focus()
    } else onChoose(row.choice, where)
  }
  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (rows.length === 0) return
      const d = e.key === 'ArrowDown' ? 1 : -1
      const next = (sel + d + rows.length) % rows.length
      setMoved(rows[next].key)
      list.current
        ?.querySelectorAll('.palette-row')
        [next]?.scrollIntoView({ block: next === 0 ? 'end' : 'nearest' })
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const row = rows[sel]
      if (row) run(row, openWhere(ctrlHeld(e), openIn))
    } else if (e.key === 'Tab' && !e.shiftKey && rows[sel] && 'fill' in rows[sel].choice) {
      // "/do" + Tab completes the command, as in a shell.
      e.preventDefault()
      run(rows[sel], openWhere(false, openIn))
    }
  }

  const note =
    mode === 'docker' || mode === 'k8s'
      ? containerNote(
          mode,
          mode === 'docker' ? docker : k8s,
          (parseSlash(query)?.rest ?? '') !== ''
        )
      : mode === 'snippets' && snippets.length === 0
        ? 'No snippets yet: save commands in Settings > Snippets.'
        : mode === 'workspaces' && workspaces.length === 0
          ? 'No saved workspaces: save your open tabs in Settings > Workspaces.'
          : null

  return (
    <Dialog
      active={active}
      label="Quick connect"
      variant="top"
      className="palette"
      onEscape={onClose}
    >
      <input
        ref={input}
        data-autofocus
        className="field palette-input"
        placeholder={
          containers ? 'Host, container or user@server:port' : 'Host or user@server:port'
        }
        aria-label="Search"
        spellCheck={false}
        value={query}
        onChange={(e) => search(e.target.value)}
        onKeyDown={onKeyDown}
      />
      <div className="palette-list" role="listbox" aria-label="Results" ref={list}>
        {rows.map((r, i) => (
          <Fragment key={r.key}>
            {r.section && r.section !== rows[i - 1]?.section && (
              <div className="palette-section" role="presentation">
                {r.section}
              </div>
            )}
            <div
              role="option"
              aria-selected={i === sel}
              className={'palette-row' + (i === sel ? ' selected' : '')}
              onMouseMove={() => i !== sel && setMoved(r.key)}
              onClick={(e) => run(r, openWhere(ctrlHeld(e), openIn))}
            >
              <RowIcon choice={r.choice} />
              <span className="palette-label">{r.label}</span>
              {r.detail && <span className="host-addr">{r.detail}</span>}
            </div>
          </Fragment>
        ))}
        {rows.length === 0 && (
          <div className="palette-empty" role="status">
            {note ?? (
              <>
                No match. <code>/help</code> lists everything; <code>user@server:port</code>{' '}
                connects.
              </>
            )}
          </div>
        )}
      </div>
      <div className="palette-hints">
        {HINTS.filter((h) => slashOn(h.id, features)).map((h) => (
          <button
            key={h.id}
            type="button"
            tabIndex={-1}
            aria-label={`/${h.id}: ${h.text}`}
            onClick={() => {
              search(`/${h.id} `)
              input.current?.focus()
            }}
          >
            <code>/{h.id}</code> {h.text}
          </button>
        ))}
        <span className="palette-keys">
          Enter: {openIn === 'tab' ? 'new tab' : 'in this tab'} · {chordLabel('ctrl+enter')}:{' '}
          {openIn === 'tab' ? 'in this tab' : 'new tab'}
        </span>
      </div>
    </Dialog>
  )
}
