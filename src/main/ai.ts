import http from 'node:http'
import { AI_HOST, MAX_AI_INPUT, systemPrompt, type AiRequest } from '../shared/ai'
import { IPC } from '../shared/ipc'
import { requireFeature } from './license'

/**
 * Ollama client. Talks to 127.0.0.1 only (the address is fixed, the port is a setting),
 * so prompts and terminal text never leave this PC.
 */

const TIMEOUT_MS = 120_000
const MAX_REPLY = 1024 * 1024

function request(
  port: number,
  method: 'GET' | 'POST',
  path: string,
  body?: unknown
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : Buffer.from(JSON.stringify(body))
    const req = http.request(
      {
        host: AI_HOST,
        port,
        method,
        path,
        timeout: TIMEOUT_MS,
        headers: data ? { 'content-type': 'application/json', 'content-length': data.length } : {}
      },
      (res) => {
        const chunks: Buffer[] = []
        let size = 0
        res.on('data', (c: Buffer) => {
          size += c.length
          if (size > MAX_REPLY) req.destroy(new Error('AI_FAILED'))
          else chunks.push(c)
        })
        res.on('end', () => {
          if ((res.statusCode ?? 500) >= 400) return reject(new Error('AI_FAILED'))
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
          } catch {
            reject(new Error('AI_FAILED'))
          }
        })
      }
    )
    req.on('timeout', () => req.destroy(new Error('AI_TIMEOUT')))
    req.on('error', (e) =>
      reject(
        new Error(
          (e as NodeJS.ErrnoException).code === 'ECONNREFUSED'
            ? 'AI_NOT_RUNNING'
            : e.message === 'AI_TIMEOUT'
              ? 'AI_TIMEOUT'
              : 'AI_FAILED'
        )
      )
    )
    if (data) req.write(data)
    req.end()
  })
}

export async function listModels(port: number): Promise<string[]> {
  const r = (await request(port, 'GET', '/api/tags')) as {
    models?: Array<{ name?: unknown; capabilities?: unknown }>
  }
  return (r.models ?? [])
    .filter((m) => !Array.isArray(m.capabilities) || m.capabilities.includes('completion'))
    .map((m) => m.name)
    .filter((n): n is string => typeof n === 'string')
}

export async function ask(port: number, r: AiRequest): Promise<string> {
  const text = r.text.slice(0, MAX_AI_INPUT)
  const out = (await request(port, 'POST', '/api/generate', {
    model: r.model,
    system: systemPrompt(r.mode, r.shell),
    prompt: text,
    stream: false,
    think: false,
    // The agent answers in JSON; Ollama holds the model to it.
    ...(r.mode === 'agent' ? { format: 'json' } : {}),
    options: { temperature: 0.2 }
  })) as { response?: unknown }
  if (typeof out.response !== 'string') throw new Error('AI_FAILED')
  return out.response.trim()
}

/** IPC: models and questions, only while Settings > Features > Local AI is on. */
export function registerAiIpc(
  ipcMain: Electron.IpcMain,
  settings: () => { aiEnabled: boolean; aiModel: string; aiPort: number }
): void {
  ipcMain.handle(IPC.aiModels, () => {
    const s = settings()
    return listModels(s.aiPort)
  })
  ipcMain.handle(IPC.aiAsk, async (_e, p: unknown) => {
    const s = settings()
    if (!s.aiEnabled) throw new Error('AI_DISABLED')
    requireFeature('ai')
    const o = typeof p === 'object' && p !== null ? (p as Record<string, unknown>) : {}
    if (
      (o.mode !== 'command' && o.mode !== 'explain' && o.mode !== 'agent') ||
      typeof o.text !== 'string' ||
      o.text.trim() === '' ||
      typeof o.shell !== 'string' ||
      o.shell.length > 200
    )
      throw new Error('INVALID_ARGS')
    const model = s.aiModel || (await listModels(s.aiPort))[0]
    if (!model) throw new Error('AI_NO_MODEL')
    return ask(s.aiPort, { mode: o.mode, text: o.text, shell: o.shell, model })
  })
}
