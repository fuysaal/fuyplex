/**
 * Shells inside containers: Docker (or Podman) containers and Kubernetes pods, opened
 * with the engine's own CLI (`docker exec -it`, `kubectl exec -it`) in a terminal tab.
 */

/** What a container tab runs. Names are checked (isContainerTarget) before any CLI starts. */
export type ContainerTarget =
  | { kind: 'docker'; engine: 'docker' | 'podman'; id: string; name: string }
  | {
      kind: 'k8s'
      context: string
      namespace: string
      pod: string
      /** null: the pod's default container. */
      container: string | null
    }

export interface DockerContainer {
  id: string
  name: string
  image: string
  status: string
}

export interface KubePod {
  namespace: string
  name: string
  containers: string[]
  phase: string
}

/** One engine's answer: not installed, not reachable (error), or its list. */
export interface EngineList<T> {
  /** The CLI was found on this PC. */
  installed: boolean
  /** Why the list is empty although the CLI is there (daemon stopped, no cluster…). */
  error: string | null
  items: T[]
}

export interface ContainerLists {
  docker: EngineList<DockerContainer> & { engine: 'docker' | 'podman' }
  k8s: EngineList<KubePod> & { contexts: string[]; context: string | null }
}

// Docker: container ids are hex; names [a-zA-Z0-9][a-zA-Z0-9_.-]*.
const DOCKER_ID = /^[0-9a-f]{12,64}$/
const DOCKER_NAME = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,254}$/
// Kubernetes object names: DNS-1123 labels / subdomains.
const K8S_NAME = /^[a-z0-9]([-a-z0-9.]{0,251}[a-z0-9])?$/
// kubeconfig context names are free text in practice ("arn:aws:eks:…/x", "user@cluster").
const CONTEXT = /^[\w.@:/+-]{1,253}$/

/** A target that is safe to hand to a CLI as separate arguments (no options, no spaces). */
export function isContainerTarget(v: unknown): v is ContainerTarget {
  if (typeof v !== 'object' || v === null) return false
  const t = v as Record<string, unknown>
  if (t.kind === 'docker')
    return (
      (t.engine === 'docker' || t.engine === 'podman') &&
      typeof t.id === 'string' &&
      DOCKER_ID.test(t.id) &&
      typeof t.name === 'string' &&
      DOCKER_NAME.test(t.name)
    )
  if (t.kind === 'k8s')
    return (
      typeof t.context === 'string' &&
      CONTEXT.test(t.context) &&
      !t.context.startsWith('-') &&
      typeof t.namespace === 'string' &&
      K8S_NAME.test(t.namespace) &&
      typeof t.pod === 'string' &&
      K8S_NAME.test(t.pod) &&
      (t.container === null || (typeof t.container === 'string' && K8S_NAME.test(t.container)))
    )
  return false
}

/** Tab title: "web (docker)", "api-7d9f / app (k8s prod)". */
export function containerTitle(t: ContainerTarget): string {
  return t.kind === 'docker'
    ? `${t.name} (${t.engine})`
    : `${t.pod}${t.container ? ` / ${t.container}` : ''} (k8s ${t.namespace})`
}
