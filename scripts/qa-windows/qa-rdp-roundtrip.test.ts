import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import { expect, test } from 'vitest'
import { openRdp, windowsRdpDeps } from '../../src/main/sessions/rdp'
import { parseRdpFile } from '../../src/main/backup/formats'

test('real Windows .rdp file has UTF-16LE BOM, safe settings and round trips without a password', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-qa-rdp-'))
  try {
    const deps = windowsRdpDeps(dir, path.join(dir, 'ledger.json'))
    const target = { host: 'rdp.example.invalid', port: 3391, username: 'DOMAIN\\qa', password: null }
    const child = new EventEmitter()
    let file = ''
    await openRdp(target, {
      ...deps,
      client: () => 'mstsc.exe',
      run: async () => { throw Error('No credential store should be touched') },
      addCredential: async () => { throw Error('No credential store should be touched') },
      launch: (_cmd, args) => {
        file = args[0]
        queueMicrotask(() => child.emit('spawn'))
        return child as never
      }
    })
    const bytes = fs.readFileSync(file)
    expect([...bytes.subarray(0, 2)]).toEqual([255, 254])
    const text = bytes.subarray(2).toString('utf16le')
    expect(text).toContain('full address:s:rdp.example.invalid:3391\r\n')
    expect(text).toContain('authentication level:i:2\r\n')
    expect(text).not.toMatch(/password/i)
    const parsed = parseRdpFile(text, file)
    expect(parsed.hosts[0]).toMatchObject({ protocol: 'rdp', host: target.host, port: target.port, username: target.username })
    child.emit('exit', 0)
    expect(fs.existsSync(file)).toBe(false)
    console.log('RDP_FILE_PASS UTF-16LE BOM + safe fields + import round trip; no network/credential access')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
