import { WINDOW_WEB_PREFERENCES, CSP } from '../../src/main/window'
test('secure web preferences', () => {
  expect(WINDOW_WEB_PREFERENCES).toMatchObject({
    contextIsolation: true,
    sandbox: true,
    nodeIntegration: false,
    webSecurity: true
  })
})
test('csp locks to self', () => {
  expect(CSP.startsWith("default-src 'self'")).toBe(true)
})
test('window uses the Fuyplex icon', async () => {
  const { WINDOW_ICON } = await import('../../src/main/window')
  expect(WINDOW_ICON).toMatch(/resources\/icon\.png/)
})
test('first paint matches the saved theme background', async () => {
  const { firstPaintColor } = await import('../../src/main/window')
  expect(firstPaintColor('dark')).toBe('#141414')
  expect(firstPaintColor('light')).toBe('#ffffff')
})
test('csp allows compiling WebAssembly (Sixel) but never eval', () => {
  expect(CSP).toContain("script-src 'self' 'wasm-unsafe-eval'")
  expect(CSP).not.toMatch(/'unsafe-eval'/)
})
