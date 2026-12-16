import { describe, expect, test } from 'vitest'
import { draftProblem, draftToRef, refToDraft } from '../../src/renderer/src/components/vaultDraft'

describe('host editor password manager fields', () => {
  test('round trip for each manager', () => {
    for (const r of [
      { kind: 'onepassword' as const, ref: 'op://P/web/password' },
      { kind: 'bitwarden' as const, item: 'web-01' },
      { kind: 'keepassxc' as const, database: 'C:\\p.kdbx', entry: 'S/web', keyFile: null },
      { kind: 'keepassxc' as const, database: 'C:\\p.kdbx', entry: 'S/web', keyFile: 'C:\\k' }
    ]) {
      expect(draftToRef(refToDraft(r))).toEqual(r)
    }
  })

  test('nothing chosen is no reference and no problem', () => {
    const d = refToDraft(null)
    expect(draftToRef(d)).toBeNull()
    expect(draftProblem(d)).toBeNull()
  })

  test('trims, and says what is missing', () => {
    const d = { ...refToDraft(null), kind: 'keepassxc' as const, database: ' C:\\p.kdbx ' }
    expect(draftProblem(d)).toMatch(/KeePassXC/)
    expect(draftToRef({ ...d, entry: ' web ' })).toEqual({
      kind: 'keepassxc',
      database: 'C:\\p.kdbx',
      entry: 'web',
      keyFile: null
    })
    expect(draftProblem({ ...refToDraft(null), kind: 'onepassword', ref: 'web' })).toMatch(
      /op:\/\//
    )
    expect(draftProblem({ ...refToDraft(null), kind: 'bitwarden', item: '--raw' })).toMatch(
      /Bitwarden/
    )
  })
})

test('a KeePassXC entry picked from the list keeps the spaces of its name; a typed one is trimmed', () => {
  const ref = {
    kind: 'keepassxc',
    database: 'C:\\k.kdbx',
    entry: 'Lab/web ',
    keyFile: null
  } as const
  const d = refToDraft(ref)
  expect(draftToRef(d)).toEqual(ref)
  expect(draftToRef({ ...d, entry: ' Lab/db ' })).toMatchObject({ entry: 'Lab/db' })
})
