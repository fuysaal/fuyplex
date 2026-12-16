import { describe, it, expect } from 'vitest'
import { extractErrorCode } from '../../src/shared/ipc'

describe('extractErrorCode', () => {
  it('extracts known code from Electron wrapper', () => {
    expect(extractErrorCode("Error invoking remote method 'hosts:save': Error: INVALID_HOST")).toBe(
      'INVALID_HOST'
    )
  })
  it('rejects unknown or unanchored codes', () => {
    expect(extractErrorCode('unexpected EOF')).toBeNull()
    expect(extractErrorCode("Error invoking remote method 'x': Error: FOO_BAR")).toBeNull()
    expect(extractErrorCode('INVALID_HOST')).toBeNull()
  })
})
