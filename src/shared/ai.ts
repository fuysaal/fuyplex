/** Local AI assistant (Ollama on this PC). Nothing leaves the machine: only 127.0.0.1 is called. */

export type AiMode = 'command' | 'explain' | 'agent'

export interface AiRequest {
  mode: AiMode
  /** What the user asked, or the terminal text to explain. */
  text: string
  /** Shell the answer is for, e.g. "PowerShell 7 on Windows" or "bash over SSH". */
  shell: string
  model: string
}

export const MAX_AI_INPUT = 8000

export function systemPrompt(mode: AiMode, shell: string): string {
  if (mode === 'agent')
    return (
      `You help a person reach a goal in ${shell}, one command at a time. They run each command themselves and send you its output. ` +
      'Reply with JSON only: {"thought": "<one short sentence>", "command": "<one command line>"} for the next step, ' +
      'or {"done": true, "summary": "<what you found or did, at most 6 short lines>"} when the goal is reached or cannot be. ' +
      'Prefer commands that only read. Never delete, overwrite, format, stop services or change users unless the goal clearly asks for it. ' +
      'Never repeat a command that already failed the same way.'
    )
  return mode === 'command'
    ? `You write one command for ${shell}. Reply with the command only: no explanation, no markdown, no backticks. ` +
        'If several steps are needed, join them on one line the way that shell does. Never add commands that delete data unless asked.'
    : `You explain terminal text for someone using ${shell}. Be brief: what it means, the likely cause, and the next command to try. ` +
        'Plain text, at most 8 short lines.'
}

/** First command line of a model reply: code fences, prompts ($ / PS>) and quotes removed. */
export function extractCommand(reply: string): string {
  let s = reply.trim()
  const fence = /```[a-zA-Z0-9_-]*\r?\n?([\s\S]*?)```/.exec(s)
  if (fence) s = fence[1].trim()
  const line =
    s
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l !== '') ?? ''
  return line
    .replace(/^(?:\$|#|>|PS [^>]*>)\s+/, '')
    .replace(/^`(.*)`$/, '$1')
    .trim()
}

export type AgentReply =
  | { kind: 'step'; thought: string; command: string }
  | { kind: 'done'; summary: string }
  | { kind: 'bad'; text: string }

/** The model's JSON (possibly wrapped in text or fences) as a step or the end. */
export function parseAgentReply(reply: string): AgentReply {
  const m = /\{[\s\S]*\}/.exec(reply)
  if (!m) return { kind: 'bad', text: reply.trim() }
  try {
    const o = JSON.parse(m[0]) as Record<string, unknown>
    if (o.done === true) return { kind: 'done', summary: String(o.summary ?? '').trim() || 'Done.' }
    const command = typeof o.command === 'string' ? extractCommand(o.command) : ''
    if (command) return { kind: 'step', thought: String(o.thought ?? '').trim(), command }
  } catch {
    /* not JSON */
  }
  return { kind: 'bad', text: reply.trim() }
}

/** Commands that can destroy data or stop a machine: always asked about twice. */
const DANGER =
  /(\brm\s+-[a-z]*[rf][a-z]*\b|\bmkfs|\bdd\s+if=|\bshred\b|\bwipefs\b|>\s*\/dev\/sd|\b(shutdown|reboot|halt|poweroff)\b|\bsystemctl\s+(stop|disable|mask)\b|\buserdel\b|\bchmod\s+-R\s+0?7{3}|\bchown\s+-R\b|Remove-Item\b.*-Recurse|\bFormat-Volume\b|\bClear-Disk\b|\bStop-Computer\b|\bRestart-Computer\b|\bdel\s+\/[sq]|\bformat\s+[a-z]:|\bdrop\s+(table|database)\b|\btruncate\s+table\b|:\(\)\s*\{)/i
export const isDangerous = (command: string): boolean => DANGER.test(command)

/** Terminal output as plain text for the model: colours and control codes removed. */
/* eslint-disable no-control-regex */
const CONTROL =
  /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(\x07|\x1b\\)|\x1b[()][A-Z0-9]|[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g
/* eslint-enable no-control-regex */

export function plainOutput(raw: string, max = 3000): string {
  const s = raw.replace(CONTROL, '')
  const t = s.replace(/\r\n?/g, '\n')
  return t.length > max ? '…' + t.slice(-max) : t
}

/** Host part of an Ollama URL must be this PC. */
export const AI_HOST = '127.0.0.1'
export const isAiPort = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 65535
