/**
 * Masks secrets in text before it leaves Fuyplex (reports, evidence). Pattern
 * based: it catches common forms, not every secret, so a report is still
 * worth a read before it is sent.
 */

const RULES: Array<{ kind: string; re: RegExp; keep?: number }> = [
  {
    kind: 'private key',
    re: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g
  },
  { kind: 'AWS key', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { kind: 'GitHub token', re: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{40,})\b/g },
  { kind: 'GitLab token', re: /\bglpat-[A-Za-z0-9_-]{20,}\b/g },
  { kind: 'Slack token', re: /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g },
  { kind: 'Google API key', re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { kind: 'Stripe key', re: /\b(?:sk|rk)_(?:live|test)_[0-9a-zA-Z]{20,}\b/g },
  { kind: 'OpenAI/Anthropic key', re: /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}\b/g },
  { kind: 'JWT', re: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g },
  { kind: 'bearer token', re: /\b(Bearer\s+)[A-Za-z0-9._~+/-]{16,}=*/gi, keep: 1 },
  {
    kind: 'password',
    re: /\b((?:pass(?:word)?|passwd|pwd|secret|api[_-]?key|token|access[_-]?key)\s*[=:]\s*)(?!\[REDACTED)("[^"\n]+"|'[^'\n]+'|[^\s'",;]+)/gi,
    keep: 1
  },
  { kind: 'URL password', re: /\b([a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:)[^\s@/]+(?=@)/gi, keep: 1 },
  { kind: 'NTLM hash', re: /\b[0-9a-fA-F]{32}:[0-9a-fA-F]{32}\b/g }
]

export function redact(text: string): { text: string; count: number } {
  let count = 0
  let out = text
  for (const r of RULES) {
    out = out.replace(r.re, (...m: string[]) => {
      count++
      const kept = r.keep ? m.slice(1, r.keep + 1).join('') : ''
      return `${kept}[REDACTED ${r.kind}]`
    })
  }
  return { text: out, count }
}
