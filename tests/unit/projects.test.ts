import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ProjectStore, sha256 } from '../../src/main/store/projects'
import { buildReport } from '../../src/main/report'

let dir: string
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-proj-'))
})
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

test('projects, the active one, its logs and evidence persist', () => {
  const s = new ProjectStore(dir)
  const p = s.save({
    name: ' ACME pentest ',
    client: 'ACME',
    scope: ['10.0.0.0/24', ' *.acme.local ', '10.0.0.0/24'],
    notes: ''
  })
  expect(p).toMatchObject({
    name: 'ACME pentest',
    scope: ['10.0.0.0/24', '*.acme.local'],
    logs: []
  })
  expect(() => s.save({ name: 'x', client: '', scope: ['not valid/99'], notes: '' })).toThrow(
    'INVALID_ARGS'
  )
  s.addLog('ignored.log') // nothing active
  s.setActive(p.id)
  s.addLog('a.log')
  s.addLog('a.log')
  const e = s.addEvidence(
    p.id,
    { source: 'root@10.0.0.5', cwd: '/root', text: 'uid=0(root)', note: 'Root shell' },
    new Date('2026-11-29T10:00:00Z')
  )
  expect(e.sha256).toBe(sha256('uid=0(root)'))
  s.noteEvidence(p.id, e.id, 'Root shell via sudo', 'critical')
  const img = s.addEvidence(p.id, { source: 'web', cwd: null, image: 'iVBORw0KGgo=' })
  expect(img.image).toBe('iVBORw0KGgo=')
  expect(img.sha256).toHaveLength(64)
  const again = new ProjectStore(dir)
  expect(again.active()?.logs).toEqual(['a.log'])
  const back = again.evidence(p.id)
  expect(back[0]).toMatchObject({ note: 'Root shell via sudo', severity: 'critical' })
  expect(back[1]).toMatchObject({ image: 'iVBORw0KGgo=' })
  // Clearing the severity removes it.
  again.noteEvidence(p.id, e.id, 'Root shell via sudo', null)
  expect(again.evidence(p.id)[0].severity).toBeUndefined()
  expect(() => again.noteEvidence(p.id, e.id, 'x', 'nope')).toThrow('INVALID_ARGS')
  expect(() => again.addEvidence(p.id, { source: '', cwd: null, text: '   ' })).toThrow(
    'INVALID_ARGS'
  )
  again.remove(p.id)
  expect(again.active()).toBeNull()
  expect(() => again.evidence(p.id)).toThrow('INVALID_ARGS')
})

test('report: evidence in time order, secrets masked, HTML escaped', () => {
  const project = {
    id: 'x',
    name: 'ACME <web>',
    client: 'ACME',
    scope: ['10.0.0.0/24'],
    notes: 'admin password=Winter2026!',
    created: '2026-11-01T08:00:00.000Z',
    logs: []
  }
  const ev = [
    {
      id: '2',
      at: '2026-11-02T10:00:00.000Z',
      source: 'b',
      cwd: null,
      text: 'second ``` fence',
      sha256: 'h2',
      note: ''
    },
    {
      id: '1',
      at: '2026-11-02T09:00:00.000Z',
      source: 'a',
      cwd: '/tmp',
      text: 'token=ghp_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      sha256: 'h1',
      note: 'Found a token',
      severity: 'critical' as const
    },
    {
      id: '3',
      at: '2026-11-02T11:00:00.000Z',
      source: 'c',
      cwd: null,
      text: '',
      image: 'iVBORw0KGgo=',
      sha256: 'h3',
      note: 'Screenshot'
    }
  ]
  const logs = [
    {
      name: 'l',
      label: 'root@10.0.0.5:22',
      started: Date.UTC(2026, 10, 2),
      size: 1234,
      sha256: 'abc',
      verdict: 'modified' as const
    }
  ]
  const md = buildReport({
    project,
    evidence: ev,
    logs,
    format: 'markdown',
    redact: true,
    now: new Date('2026-11-03T00:00:00Z'),
    app: '0.1.0'
  })
  // Critical sorts before the unrated ones.
  expect(md.text.indexOf('Found a token')).toBeLessThan(md.text.indexOf('second'))
  expect(md.text).toContain('[CRITICAL]')
  expect(md.text).toContain('**critical:** 1')
  expect(md.text).not.toContain('Winter2026!')
  expect(md.text).not.toContain('ghp_aaaa')
  expect(md.text).toContain('````text') // fence longer than the ``` inside
  expect(md.text).toContain('CHANGED since it was sealed')
  expect(md.redacted).toBe(2)
  const html = buildReport({
    project,
    evidence: ev,
    logs,
    format: 'html',
    redact: false,
    now: new Date(),
    app: '0.1.0'
  })
  expect(html.text).toContain('ACME &lt;web&gt;')
  expect(html.text).not.toContain('<web>')
  expect(html.text).toContain('Winter2026!')
  expect(html.text).toContain("default-src 'none'")
  expect(html.text).toContain('img-src data:')
  expect(html.text).toContain('data:image/png;base64,iVBORw0KGgo=')
})
