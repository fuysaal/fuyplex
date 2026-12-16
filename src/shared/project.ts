/** Engagements (projects): what the renderer sees. */

export interface Project {
  id: string
  name: string
  client: string
  /** Hosts, wildcards, IPv4 addresses, ranges and CIDR blocks (src/shared/scope.ts). */
  scope: string[]
  /** Free notes (Markdown). */
  notes: string
  created: string
  /** Session logs written while the project was active. */
  logs: string[]
}

export interface ProjectInput {
  id?: string
  name: string
  client: string
  scope: string[]
  notes: string
}

export const SEVERITIES = ['critical', 'high', 'medium', 'low', 'info'] as const
export type Severity = (typeof SEVERITIES)[number]
export const isSeverity = (v: unknown): v is Severity => SEVERITIES.includes(v as Severity)

/** A piece of terminal output or a screenshot kept as proof. */
export interface Evidence {
  id: string
  /** ISO time it was taken. */
  at: string
  /** Tab title (host or shell). */
  source: string
  /** Folder the shell reported, when known. */
  cwd: string | null
  text: string
  /** A screenshot (base64 PNG) instead of/with text. */
  image?: string
  /** SHA-256 of the text, or of the image bytes for a screenshot. */
  sha256: string
  /** The tester's note (finding, impact). */
  note: string
  /** Risk rating, or none. */
  severity?: Severity
}

export const MAX_IMAGE = 6_000_000

export const MAX_EVIDENCE_TEXT = 200_000
export const MAX_NOTE = 20_000
export const MAX_PROJECTS = 200
