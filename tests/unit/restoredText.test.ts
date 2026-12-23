// @vitest-environment jsdom
import { beforeAll, expect, test, vi } from 'vitest'
import { Terminal } from '@xterm/xterm'
import { historyText } from '../../src/renderer/src/layout/restoredText'

beforeAll(() => {
  vi.stubGlobal('matchMedia', () => ({ addEventListener: vi.fn(), removeEventListener: vi.fn() }))
})

const text = async (s: string): Promise<string> => {
  const t = new Terminal({ cols: 30, rows: 8, allowProposedApi: true })
  await new Promise<void>((r) => t.write(s, r))
  return historyText(t)
}

test('the offer to connect again is not kept, also when it wraps', async () => {
  expect(
    await text(
      'one\r\nroot@srv:~# \x1b[2m[fuyplex] press Enter to connect again, Ctrl+W to close\x1b[0m\r\n'
    )
  ).toBe('one\r\nroot@srv:~# ')
  expect(await text('one\r\ntwo\r\n')).toBe('one\r\ntwo')
})
