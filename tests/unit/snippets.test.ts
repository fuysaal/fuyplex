import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { SnippetStore } from '../../src/main/store/snippets'

let file: string
beforeEach(() => {
  file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-snip-')), 'snippets.json')
})
afterEach(() => fs.rmSync(path.dirname(file), { recursive: true, force: true }))

test('saves, edits and removes snippets; survives a restart', () => {
  const s = new SnippetStore(file)
  const a = s.save({ name: ' Ports ', command: 'ss -tulpn', run: true })
  expect(a).toMatchObject({ name: 'Ports', command: 'ss -tulpn', run: true })
  s.save({ id: a.id, name: 'Listening ports', command: 'ss -tulpn', run: false })
  const b = s.save({ name: 'nmap', command: 'nmap -sV -T4 ', run: false })
  expect(new SnippetStore(file).list().map((x) => x.name)).toEqual(['Listening ports', 'nmap'])
  s.remove(b.id)
  expect(new SnippetStore(file).list()).toHaveLength(1)
})

test('rejects empty, oversized and unknown input; a corrupt file loads empty', () => {
  const s = new SnippetStore(file)
  expect(() => s.save({ name: '', command: 'x', run: false })).toThrow('INVALID_ARGS')
  expect(() => s.save({ name: 'x', command: '', run: false })).toThrow('INVALID_ARGS')
  expect(() => s.save({ name: 'x', command: 'y'.repeat(10_001), run: false })).toThrow(
    'INVALID_ARGS'
  )
  expect(() => s.save({ id: 'nope', name: 'x', command: 'y', run: false })).toThrow('INVALID_ARGS')
  fs.writeFileSync(file, '{oops')
  expect(new SnippetStore(file).list()).toEqual([])
})

test('rejects non-boolean snippet flags before normalization', () => {
  const s = new SnippetStore(file)
  for (const bad of [{ bar: 'false' }, { macro: 1 }, { macro: null }]) {
    expect(() => s.save({ name: 'x', command: 'echo x', run: false, ...bad } as never)).toThrow(
      'INVALID_ARGS'
    )
  }
  expect(s.list()).toEqual([])
  expect(fs.existsSync(file)).toBe(false)
})
