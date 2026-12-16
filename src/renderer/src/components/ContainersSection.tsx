import { useEffect, useState } from 'react'
import type { ContainerLists, ContainerTarget } from '../../../shared/containers'

/**
 * Terminals dialog: running Docker / Podman containers and Kubernetes pods. Open starts
 * `docker exec -it` / `kubectl exec -it` with bash (or sh) in a new tab.
 */
export default function ContainersSection({
  onOpen
}: {
  onOpen(t: ContainerTarget): void
}): React.JSX.Element {
  const [lists, setLists] = useState<ContainerLists | null>(null)
  const [busy, setBusy] = useState(true)
  const [context, setContext] = useState<string | null>(null)
  const [filter, setFilter] = useState('')
  // Picked per pod with several containers; the pod's default otherwise.
  const [picked, setPicked] = useState<Record<string, string>>({})

  const load = (ctx: string | null): void => {
    setBusy(true)
    window.fuyplex.containersList(ctx).then(
      (l) => {
        setLists(l)
        setContext(l.k8s.context)
        setBusy(false)
      },
      () => setBusy(false)
    )
  }
  useEffect(() => {
    let live = true
    window.fuyplex.containersList(null).then(
      (l) => {
        if (!live) return
        setLists(l)
        setContext(l.k8s.context)
        setBusy(false)
      },
      () => live && setBusy(false)
    )
    return () => {
      live = false
    }
  }, [])

  const q = filter.trim().toLowerCase()
  const match = (...s: string[]): boolean => q === '' || s.some((x) => x.toLowerCase().includes(q))
  const docker = lists?.docker
  const k8s = lists?.k8s
  const engine = docker?.engine === 'podman' ? 'Podman' : 'Docker'
  const nothing = lists !== null && !docker?.installed && !k8s?.installed

  return (
    <section className="terminals-group containers" aria-label="Containers">
      <div className="terminals-head">
        <h3 className="pane-subtitle">Containers</h3>
        <span className="row">
          <input
            className="field"
            aria-label="Filter containers"
            placeholder="Filter"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <button disabled={busy} onClick={() => load(context)}>
            {busy ? 'Looking…' : 'Refresh'}
          </button>
        </span>
      </div>
      {lists === null && busy && <p className="hint">Looking for containers…</p>}
      {nothing && (
        <p className="hint">
          Neither docker, podman nor kubectl was found. Install Docker Desktop (winget install
          Docker.DockerDesktop) or kubectl (winget install Kubernetes.kubectl), then Refresh.
        </p>
      )}
      {docker?.installed && (
        <div className="terminals-group" aria-label={`${engine} containers`}>
          <div className="terminals-group-name">{engine}</div>
          {docker.error && <p className="hint">{docker.error}</p>}
          {!docker.error && docker.items.length === 0 && (
            <p className="hint">No running containers.</p>
          )}
          {docker.items
            .filter((c) => match(c.name, c.image))
            .map((c) => (
              <div key={c.id} className="terminals-row">
                <span className="terminals-label">
                  {c.name}
                  <span className="hint">
                    {c.image} · {c.status}
                  </span>
                </span>
                <button
                  aria-label={`Open a shell in ${c.name}`}
                  onClick={() =>
                    onOpen({ kind: 'docker', engine: docker.engine, id: c.id, name: c.name })
                  }
                >
                  Open
                </button>
              </div>
            ))}
        </div>
      )}
      {k8s?.installed && (
        <div className="terminals-group" aria-label="Kubernetes pods">
          <div className="terminals-group-name">
            Kubernetes
            {k8s.contexts.length > 0 && (
              <select
                className="field"
                aria-label="Kubernetes context"
                value={context ?? ''}
                disabled={busy}
                onChange={(e) => {
                  setContext(e.target.value)
                  load(e.target.value)
                }}
              >
                {k8s.contexts.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            )}
          </div>
          {k8s.error && <p className="hint">{k8s.error}</p>}
          {!k8s.error && k8s.items.length === 0 && <p className="hint">No running pods.</p>}
          {k8s.items
            .filter((p) => match(p.name, p.namespace, ...p.containers))
            .map((p) => {
              const key = `${p.namespace}/${p.name}`
              const chosen = picked[key] ?? p.containers[0] ?? ''
              return (
                <div key={key} className="terminals-row">
                  <span className="terminals-label">
                    {p.name}
                    <span className="hint">{p.namespace}</span>
                  </span>
                  <span className="terminals-buttons">
                    {p.containers.length > 1 && (
                      <select
                        className="field"
                        aria-label={`Container of ${p.name}`}
                        value={chosen}
                        onChange={(e) => setPicked({ ...picked, [key]: e.target.value })}
                      >
                        {p.containers.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    )}
                    <button
                      aria-label={`Open a shell in ${p.name}`}
                      onClick={() =>
                        onOpen({
                          kind: 'k8s',
                          context: context ?? '',
                          namespace: p.namespace,
                          pod: p.name,
                          container: p.containers.length > 1 ? chosen : null
                        })
                      }
                    >
                      Open
                    </button>
                  </span>
                </div>
              )
            })}
        </div>
      )}
      <p className="hint">
        Opens bash when the image has it, else sh. Images without a shell (distroless) cannot be
        entered this way.
      </p>
    </section>
  )
}
