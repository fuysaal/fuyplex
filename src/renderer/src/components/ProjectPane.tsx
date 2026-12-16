import { useEffect, useState } from 'react'
import type { Evidence, Project, ProjectInput } from '../../../shared/project'
import { isScopeEntry } from '../../../shared/scope'
import { SEVERITIES, type Severity } from '../../../shared/project'

interface Props {
  focused: boolean
  onFocus(): void
  /** The active project changed (title bar chip, scope checks). */
  onChanged(): void
}

const EMPTY: ProjectInput = { name: '', client: '', scope: [], notes: '' }

const when = (iso: string): string => new Date(iso).toLocaleString()

/** One piece of evidence: its text as taken, and an editable note. */
function EvidenceCard({
  e,
  projectId,
  onRemoved
}: {
  e: Evidence
  projectId: string
  onRemoved(): void
}): React.JSX.Element {
  const [note, setNote] = useState(e.note)
  const [severity, setSeverity] = useState<Severity | ''>(e.severity ?? '')
  const [confirm, setConfirm] = useState(false)
  const saveNote = (sev: Severity | '' = severity): void => {
    void window.fuyplex.noteEvidence(projectId, e.id, note, sev === '' ? null : sev)
  }
  return (
    <article
      className={'evidence-card' + (e.severity ? ` sev-${e.severity}` : '')}
      aria-label={`Evidence from ${e.source}`}
    >
      <header className="evidence-head">
        <span className="evidence-time">{when(e.at)}</span>
        <span className="evidence-source">{e.source}</span>
        {e.cwd && <code className="evidence-cwd">{e.cwd}</code>}
        <select
          className="field evidence-sev"
          aria-label="Severity"
          value={severity}
          onChange={(ev) => {
            const sev = ev.target.value as Severity | ''
            setSeverity(sev)
            saveNote(sev)
          }}
        >
          <option value="">No severity</option>
          {SEVERITIES.map((sv) => (
            <option key={sv} value={sv}>
              {sv}
            </option>
          ))}
        </select>
        <span className="evidence-sha" title={`SHA-256 when taken: ${e.sha256}`}>
          SHA-256 {e.sha256.slice(0, 12)}…
        </span>
        {confirm ? (
          <>
            <button
              className="danger"
              onClick={() => void window.fuyplex.removeEvidence(projectId, e.id).then(onRemoved)}
            >
              Delete
            </button>
            <button onClick={() => setConfirm(false)}>Cancel</button>
          </>
        ) : (
          <button
            className="danger-text"
            aria-label="Delete evidence"
            onClick={() => setConfirm(true)}
          >
            Delete
          </button>
        )}
      </header>
      {e.image ? (
        <img
          className="evidence-image"
          alt={`Screenshot from ${e.source}`}
          src={`data:image/png;base64,${e.image}`}
        />
      ) : (
        <pre className="evidence-text">{e.text}</pre>
      )}
      <textarea
        className="field evidence-note"
        aria-label="Note"
        placeholder="Finding, impact, how it was reproduced…"
        rows={2}
        value={note}
        onChange={(ev) => setNote(ev.target.value)}
        onBlur={() => {
          if (note !== e.note) saveNote()
        }}
      />
    </article>
  )
}

/**
 * Project (engagement) mode: a client's scope and notes; while it is active,
 * session logs are filed under it, connections outside the scope are flagged
 * and terminal output can be kept as evidence (Ctrl+Shift+E). Exports a
 * Markdown or HTML report with SHA-256 hashes, secrets masked.
 */
export default function ProjectPane({ focused, onFocus, onChanged }: Props): React.JSX.Element {
  const [list, setList] = useState<Project[]>([])
  const [active, setActive] = useState<string | null>(null)
  const [sel, setSel] = useState<string | null>(null)
  const [form, setForm] = useState<ProjectInput>(EMPTY)
  const [scopeText, setScopeText] = useState('')
  const [evidence, setEvidence] = useState<Evidence[]>([])
  const [msg, setMsg] = useState<{ error: boolean; text: string } | null>(null)
  const [redact, setRedact] = useState(true)
  const [confirmDelete, setConfirmDelete] = useState(false)

  const load = (pick?: string | null): void => {
    void window.fuyplex.listProjects().then((r) => {
      setList(r.projects)
      setActive(r.active)
      const id = pick !== undefined ? pick : (sel ?? r.active ?? r.projects[0]?.id ?? null)
      const p = r.projects.find((x) => x.id === id) ?? null
      setSel(p?.id ?? null)
      if (p) {
        setForm({ id: p.id, name: p.name, client: p.client, scope: p.scope, notes: p.notes })
        setScopeText(p.scope.join('\n'))
        void window.fuyplex.listEvidence(p.id).then(setEvidence, () => setEvidence([]))
      } else {
        setForm(EMPTY)
        setScopeText('')
        setEvidence([])
      }
    })
  }
  useEffect(() => load(), []) // eslint-disable-line react-hooks/exhaustive-deps
  // Evidence is added from terminal tabs: refresh while this tab is shown.
  useEffect(() => {
    if (!sel) return
    const t = setInterval(() => {
      if (document.visibilityState === 'visible')
        void window.fuyplex.listEvidence(sel).then(setEvidence, () => {})
    }, 3000)
    return () => clearInterval(t)
  }, [sel])

  const scope = scopeText
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean)
  const badScope = scope.filter((s) => !isScopeEntry(s))
  const project = list.find((p) => p.id === sel) ?? null

  const save = (): void => {
    if (form.name.trim() === '') return setMsg({ error: true, text: 'The project needs a name' })
    if (badScope.length)
      return setMsg({ error: true, text: `Not a host, address or range: ${badScope[0]}` })
    window.fuyplex.saveProject({ ...form, scope }).then(
      (p) => {
        setMsg({ error: false, text: 'Saved' })
        load(p.id)
        onChanged()
      },
      () => setMsg({ error: true, text: 'Could not save the project' })
    )
  }

  const activate = (id: string | null): void => {
    void window.fuyplex.activateProject(id).then(() => {
      load(sel)
      onChanged()
    })
  }

  const report = (format: 'markdown' | 'html'): void => {
    if (!project) return
    window.fuyplex.exportReport(project.id, format, redact).then(
      (r) => {
        if (r)
          setMsg({
            error: false,
            text: redact
              ? `Report saved; ${r.redacted} secret(s) masked. Read it once before sending.`
              : 'Report saved (nothing masked).'
          })
      },
      () => setMsg({ error: true, text: 'Could not write the report' })
    )
  }

  return (
    <section
      className={'project-pane' + (focused ? ' focused' : '')}
      aria-label="Project"
      onMouseDown={onFocus}
    >
      <div className="project-top">
        <select
          className="field"
          aria-label="Project"
          value={sel ?? ''}
          onChange={(e) => {
            setMsg(null)
            if (e.target.value === '') {
              setSel(null)
              setForm(EMPTY)
              setScopeText('')
              setEvidence([])
            } else load(e.target.value)
          }}
        >
          <option value="">New project…</option>
          {list.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
              {p.id === active ? ' (active)' : ''}
            </option>
          ))}
        </select>
        {project &&
          (project.id === active ? (
            <button onClick={() => activate(null)}>Stop project mode</button>
          ) : (
            <button className="primary" onClick={() => activate(project.id)}>
              Work on this project
            </button>
          ))}
        {project && (
          <span className="project-report">
            <label className="check">
              <input
                type="checkbox"
                checked={redact}
                onChange={(e) => setRedact(e.target.checked)}
              />
              Mask secrets
            </label>
            <button onClick={() => report('markdown')}>Report (.md)</button>
            <button onClick={() => report('html')}>Report (.html)</button>
          </span>
        )}
      </div>
      {project?.id === active && (
        <p className="project-active" role="status">
          Active: new session logs are filed here, connections outside the scope get a warning, and
          Ctrl+Shift+E keeps the selected terminal output as evidence.
        </p>
      )}
      {msg && (
        <p className={msg.error ? 'form-error' : 'hint'} role={msg.error ? 'alert' : 'status'}>
          {msg.text}
        </p>
      )}

      <div className="project-grid">
        <div className="project-form">
          <h3 className="pane-subtitle">{project ? 'Project' : 'New project'}</h3>
          <label>
            Name
            <input
              className="field"
              value={form.name}
              maxLength={100}
              placeholder="ACME internal pentest"
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </label>
          <label>
            Client
            <input
              className="field"
              value={form.client}
              maxLength={100}
              onChange={(e) => setForm({ ...form, client: e.target.value })}
            />
          </label>
          <label>
            Scope (one per line)
            <textarea
              className="field mono"
              rows={5}
              spellCheck={false}
              placeholder={'10.0.0.0/24\n192.168.1.10-192.168.1.20\n*.acme.local\napp.acme.com'}
              value={scopeText}
              onChange={(e) => setScopeText(e.target.value)}
            />
          </label>
          {badScope.length > 0 && <p className="form-error">Not valid: {badScope.join(', ')}</p>}
          <label>
            Notes
            <textarea
              className="field"
              rows={6}
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
            />
          </label>
          <div className="dialog-actions">
            {project &&
              (confirmDelete ? (
                <>
                  <span className="form-error">Delete the project and its evidence?</span>
                  <button
                    className="danger"
                    onClick={() =>
                      void window.fuyplex.removeProject(project.id).then(() => {
                        setConfirmDelete(false)
                        load(null)
                        onChanged()
                      })
                    }
                  >
                    Delete
                  </button>
                  <button onClick={() => setConfirmDelete(false)}>Cancel</button>
                </>
              ) : (
                <button className="danger-text" onClick={() => setConfirmDelete(true)}>
                  Delete project
                </button>
              ))}
            <button className="primary" onClick={save}>
              {project ? 'Save' : 'Create project'}
            </button>
          </div>
          {project && (
            <p className="hint">
              {project.logs.length} session log(s) recorded while active. Session logs stay in the
              Logs tab; the report lists them with their SHA-256.
            </p>
          )}
        </div>

        <div className="project-evidence">
          <h3 className="pane-subtitle">Evidence ({evidence.length})</h3>
          {!project && <p className="hint">Create a project first.</p>}
          {project && evidence.length === 0 && (
            <p className="hint">
              Start the project, select output in a terminal and press <kbd>Ctrl+Shift+E</kbd>. Each
              piece keeps its time, source, folder and a SHA-256 of the text.
            </p>
          )}
          {project &&
            [...evidence]
              .reverse()
              .map((e) => (
                <EvidenceCard
                  key={e.id}
                  e={e}
                  projectId={project.id}
                  onRemoved={() => load(project.id)}
                />
              ))}
        </div>
      </div>
    </section>
  )
}
