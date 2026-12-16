import { SEVERITIES, type Evidence, type Project } from '../shared/project'
import type { LogVerdict } from '../shared/logs'
import { redact } from '../shared/redact'

export interface ReportLog {
  name: string
  label: string
  started: number
  size: number
  /** SHA-256 written when the log closed, or null. */
  sha256: string | null
  verdict: LogVerdict | 'open'
}

export interface ReportInput {
  project: Project
  evidence: Evidence[]
  logs: ReportLog[]
  format: 'markdown' | 'html'
  redact: boolean
  now: Date
  app: string
}

const VERDICT: Record<ReportLog['verdict'], string> = {
  ok: 'unchanged',
  modified: 'CHANGED since it was sealed',
  missing: 'not sealed',
  open: 'still being written'
}

const iso = (d: Date | number | string): string =>
  new Date(d)
    .toISOString()
    .replace('T', ' ')
    .replace(/\.\d+Z$/, ' UTC')

/** A Markdown code fence longer than any run of backticks in `s`. */
const fence = (s: string): string =>
  '`'.repeat(Math.max(3, ...[...s.matchAll(/`+/g)].map((m) => m[0].length + 1)))

const esc = (s: string): string =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!
  )

/** Evidence and session logs of a project as a Markdown or HTML report. */
export function buildReport(r: ReportInput): { text: string; redacted: number } {
  let redacted = 0
  const clean = (s: string): string => {
    if (!r.redact) return s
    const out = redact(s)
    redacted += out.count
    return out.text
  }
  const p = r.project
  const rank = (e: Evidence): number =>
    e.severity ? SEVERITIES.indexOf(e.severity) : SEVERITIES.length
  const ev = [...r.evidence].sort((a, b) => rank(a) - rank(b) || a.at.localeCompare(b.at))
  const sevCounts = SEVERITIES.map(
    (sv) => [sv, ev.filter((e) => e.severity === sv).length] as const
  ).filter(([, n]) => n > 0)
  const sevTag = (e: Evidence): string => (e.severity ? `[${e.severity.toUpperCase()}] ` : '')

  if (r.format === 'markdown') {
    const L: string[] = []
    L.push(`# ${p.name}`, '')
    if (p.client) L.push(`**Client:** ${p.client}  `)
    L.push(
      `**Started:** ${iso(p.created)}  `,
      `**Report made:** ${iso(r.now)} with Fuyplex ${r.app}`,
      ''
    )
    L.push('## Scope', '')
    L.push(...(p.scope.length ? p.scope.map((s) => `- \`${s}\``) : ['No scope was set.']), '')
    if (p.notes.trim()) L.push('## Notes', '', clean(p.notes.trim()), '')
    L.push(`## Evidence (${ev.length})`, '')
    if (sevCounts.length) L.push(sevCounts.map(([sv, n]) => `**${sv}:** ${n}`).join(' · '), '')
    if (ev.length === 0) L.push('No evidence was taken.', '')
    ev.forEach((e, i) => {
      L.push(`### ${i + 1}. ${sevTag(e)}${e.note.split('\n')[0].slice(0, 100) || e.source}`, '')
      L.push(`- **Time:** ${iso(e.at)}`, `- **Source:** ${e.source}`)
      if (e.severity) L.push(`- **Severity:** ${e.severity}`)
      if (e.cwd) L.push(`- **Folder:** \`${e.cwd}\``)
      L.push(`- **SHA-256 (as taken):** \`${e.sha256}\`${e.image ? ' (of the image)' : ''}`, '')
      if (e.note.trim()) L.push(clean(e.note.trim()), '')
      if (e.image) L.push('_Screenshot — see the HTML report to view it._', '')
      else {
        const text = clean(e.text)
        const f = fence(text)
        L.push(f + 'text', text, f, '')
      }
    })
    L.push(`## Session logs (${r.logs.length})`, '')
    if (r.logs.length) {
      L.push(
        '| Started | Session | Size | SHA-256 | Integrity |',
        '| --- | --- | --- | --- | --- |'
      )
      for (const l of r.logs)
        L.push(
          `| ${iso(l.started)} | ${l.label.replace(/\|/g, '\\|')} | ${l.size.toLocaleString('en')} B | ${l.sha256 ? '`' + l.sha256 + '`' : '—'} | ${VERDICT[l.verdict]} |`
        )
      L.push('')
    } else L.push('No session log was recorded while the project was active.', '')
    if (r.redact)
      L.push(
        '---',
        '',
        `_${redacted} secret(s) were masked automatically. Masking is pattern based: read the report before sending it._`,
        ''
      )
    return { text: L.join('\n'), redacted }
  }

  const H: string[] = []
  H.push(
    '<!doctype html><html lang="en"><head><meta charset="utf-8">',
    `<meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(p.name)}</title>`,
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:">',
    '<style>body{font:14px/1.5 system-ui,Segoe UI,sans-serif;max-width:960px;margin:32px auto;padding:0 16px;color:#1d1d1f}',
    'h1{margin-bottom:4px}h2{margin-top:32px;border-bottom:1px solid #ddd;padding-bottom:4px}',
    'pre{background:#16181d;color:#e8eaed;padding:12px;border-radius:6px;overflow:auto;font:12px/1.45 Consolas,monospace;white-space:pre-wrap;word-break:break-word}',
    'table{border-collapse:collapse;width:100%;font-size:12px}td,th{border:1px solid #ddd;padding:4px 6px;text-align:left;vertical-align:top}',
    'code{font-family:Consolas,monospace;font-size:12px;word-break:break-all}.meta{color:#555}.bad{color:#b00020;font-weight:600}',
    'img{max-width:100%;border:1px solid #ddd;border-radius:4px}',
    '.sev-critical{color:#b00020}.sev-high{color:#c0392b}.sev-medium{color:#b7791f}.sev-low{color:#1f6feb}.sev-info{color:#555}',
    '@media print{pre{background:#f4f4f4;color:#000}}</style></head><body>'
  )
  H.push(`<h1>${esc(p.name)}</h1><p class="meta">`)
  if (p.client) H.push(`Client: <b>${esc(p.client)}</b><br>`)
  H.push(
    `Started: ${esc(iso(p.created))}<br>Report made: ${esc(iso(r.now))} with Fuyplex ${esc(r.app)}</p>`
  )
  H.push('<h2>Scope</h2>')
  H.push(
    p.scope.length
      ? '<ul>' + p.scope.map((s) => `<li><code>${esc(s)}</code></li>`).join('') + '</ul>'
      : '<p>No scope was set.</p>'
  )
  if (p.notes.trim()) H.push('<h2>Notes</h2>', `<pre>${esc(clean(p.notes.trim()))}</pre>`)
  H.push(`<h2>Evidence (${ev.length})</h2>`)
  if (sevCounts.length)
    H.push(
      '<p class="meta">' +
        sevCounts.map(([sv, n]) => `<b>${esc(sv)}</b>: ${n}`).join(' · ') +
        '</p>'
    )
  if (ev.length === 0) H.push('<p>No evidence was taken.</p>')
  ev.forEach((e, i) => {
    const sev = e.severity ? ` class="sev-${esc(e.severity)}"` : ''
    H.push(
      `<h3${sev}>${i + 1}. ${esc(sevTag(e) + (e.note.split('\n')[0].slice(0, 100) || e.source))}</h3>`
    )
    H.push(
      `<p class="meta">Time: ${esc(iso(e.at))} · Source: ${esc(e.source)}${e.severity ? ` · Severity: ${esc(e.severity)}` : ''}${e.cwd ? ` · Folder: <code>${esc(e.cwd)}</code>` : ''}<br>SHA-256 (as taken): <code>${esc(e.sha256)}</code></p>`
    )
    if (e.note.trim()) H.push(`<p>${esc(clean(e.note.trim())).replace(/\n/g, '<br>')}</p>`)
    if (e.image) H.push(`<img alt="screenshot" src="data:image/png;base64,${esc(e.image)}">`)
    else H.push(`<pre>${esc(clean(e.text))}</pre>`)
  })
  H.push(`<h2>Session logs (${r.logs.length})</h2>`)
  if (r.logs.length) {
    H.push(
      '<table><tr><th>Started</th><th>Session</th><th>Size</th><th>SHA-256</th><th>Integrity</th></tr>'
    )
    for (const l of r.logs)
      H.push(
        `<tr><td>${esc(iso(l.started))}</td><td>${esc(l.label)}</td><td>${l.size.toLocaleString('en')} B</td><td><code>${esc(l.sha256 ?? '—')}</code></td><td${l.verdict === 'modified' ? ' class="bad"' : ''}>${esc(VERDICT[l.verdict])}</td></tr>`
      )
    H.push('</table>')
  } else H.push('<p>No session log was recorded while the project was active.</p>')
  if (r.redact)
    H.push(
      `<p class="meta"><i>${redacted} secret(s) were masked automatically. Masking is pattern based: read the report before sending it.</i></p>`
    )
  H.push('</body></html>')
  return { text: H.join('\n'), redacted }
}
