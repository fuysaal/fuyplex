import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { HistoryStore, MAX_PANE, cleanHistory } from '../../src/main/store/history'

const flip = (b: Buffer): Buffer => Buffer.from(b.map((x) => x ^ 0x5a))
const cipher = {
  available: () => true,
  encrypt: (s: string) => flip(Buffer.from(s)),
  decrypt: (b: Buffer) => flip(b).toString()
}
let file: string
beforeEach(() => {
  file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-history-')), 'h.bin')
})

describe('HistoryStore', () => {
  it('brings the text back and never writes it in the clear', () => {
    new HistoryStore(file, cipher).save({ a: 'top secret \x1b[31mred', b: '' })
    expect(fs.readFileSync(file).includes('secret')).toBe(false)
    expect(new HistoryStore(file, cipher).load()).toEqual({ a: 'top secret \x1b[31mred' })
    expect(fs.readdirSync(path.dirname(file))).toEqual(['h.bin'])
  })
  it('null removes the file', () => {
    const s = new HistoryStore(file, cipher)
    s.save({ a: 'x' })
    s.save(null)
    expect(fs.existsSync(file)).toBe(false)
    expect(s.load()).toEqual({})
  })
  it('writes nothing without encryption', () => {
    new HistoryStore(file, { ...cipher, available: () => false }).save({ a: 'x' })
    expect(fs.existsSync(file)).toBe(false)
  })
  it('keeps the last text while locked', () => {
    new HistoryStore(file, cipher).save({ a: 'x' })
    new HistoryStore(file, { ...cipher, open: false }).save({ a: 'y' })
    expect(new HistoryStore(file, cipher).load()).toEqual({ a: 'x' })
  })
  it('a damaged file is no history', () => {
    fs.writeFileSync(file, 'garbage')
    expect(new HistoryStore(file, cipher).load()).toEqual({})
  })
  it('drops what is malformed or too long', () => {
    expect(cleanHistory({ a: 1, 'b/..': 'x', c: 'x'.repeat(MAX_PANE + 1), d: 'ok' })).toEqual({
      d: 'ok'
    })
    expect(cleanHistory(['x'])).toEqual({})
  })
})
