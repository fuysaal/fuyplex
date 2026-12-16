import { loopbackRefuses } from '../helpers/loopback'
import http from 'node:http'
import { afterEach, expect, test } from 'vitest'
import { ask, listModels } from '../../src/main/ai'
import { extractCommand, systemPrompt } from '../../src/shared/ai'

test('extracts the command from typical model replies', () => {
  expect(extractCommand('```powershell\nGet-ChildItem -Recurse *.log\n```')).toBe(
    'Get-ChildItem -Recurse *.log'
  )
  expect(extractCommand('$ ls -la /var/log\n')).toBe('ls -la /var/log')
  expect(extractCommand('`df -h`')).toBe('df -h')
  expect(extractCommand('PS C:\\> Get-Process')).toBe('Get-Process')
  expect(extractCommand('\n\n  ss -ltnp  \nExplanation...')).toBe('ss -ltnp')
})

test('the prompt names the shell and forbids extras', () => {
  expect(systemPrompt('command', 'bash over SSH')).toMatch(/bash over SSH.*command only/)
  expect(systemPrompt('explain', 'PowerShell')).toMatch(/PowerShell/)
})

let srv: http.Server | null = null
afterEach(() => srv?.close())

test('talks to Ollama on 127.0.0.1 only and reports a missing server', async () => {
  let seen: { url?: string; body?: string; host?: string } = {}
  srv = http.createServer((req, res) => {
    let b = ''
    req.on('data', (c) => (b += c))
    req.on('end', () => {
      seen = { url: req.url, body: b, host: req.socket.localAddress }
      res.setHeader('content-type', 'application/json')
      if (req.url === '/api/tags')
        res.end(
          JSON.stringify({
            models: [
              { name: 'coder', capabilities: ['completion'] },
              { name: 'embed', capabilities: ['embedding'] }
            ]
          })
        )
      else res.end(JSON.stringify({ response: ' ls -la \n' }))
    })
  })
  await new Promise<void>((r) => srv!.listen(0, '127.0.0.1', r))
  const port = (srv.address() as { port: number }).port
  expect(await listModels(port)).toEqual(['coder'])
  expect(
    await ask(port, { mode: 'command', text: 'list files', shell: 'bash', model: 'coder' })
  ).toBe('ls -la')
  expect(seen.url).toBe('/api/generate')
  expect(JSON.parse(seen.body!)).toMatchObject({
    model: 'coder',
    prompt: 'list files',
    stream: false
  })
  expect(seen.host).toMatch(/127\.0\.0\.1/)
  srv.close()
  srv = null
  // WSL (mirrored networking) drops instead of refusing: the error is then AI_FAILED/TIMEOUT.
  if (await loopbackRefuses(port)) await expect(listModels(port)).rejects.toThrow('AI_NOT_RUNNING')
  else await expect(listModels(port)).rejects.toThrow()
})

test('agent replies, dangerous commands and plain output', async () => {
  const { parseAgentReply, isDangerous, plainOutput } = await import('../../src/shared/ai')
  expect(parseAgentReply('{"thought":"look","command":"ss -ltnp"}')).toEqual({
    kind: 'step',
    thought: 'look',
    command: 'ss -ltnp'
  })
  expect(parseAgentReply('Sure! ```json\n{"done": true, "summary": "Port 22 only"}\n```')).toEqual({
    kind: 'done',
    summary: 'Port 22 only'
  })
  expect(parseAgentReply('no json here').kind).toBe('bad')
  for (const c of [
    'rm -rf /var/www',
    'sudo mkfs.ext4 /dev/sdb1',
    'dd if=/dev/zero of=/dev/sda',
    'Remove-Item C:\\x -Recurse -Force',
    'systemctl stop nginx',
    'shutdown -h now',
    'DROP TABLE users;'
  ])
    expect(isDangerous(c)).toBe(true)
  for (const c of [
    'ls -la',
    'ss -ltnp',
    'Get-ChildItem -Recurse *.log',
    'cat /etc/os-release',
    'rmdir-like-name'
  ])
    expect(isDangerous(c)).toBe(false)
  expect(plainOutput('\x1b[32mok\x1b[0m\r\nline2\x1b]0;title\x07')).toBe('ok\nline2')
})
