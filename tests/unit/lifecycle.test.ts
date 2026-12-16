import { EventEmitter } from 'node:events'
import { expect, test, vi } from 'vitest'
import { bindSessionLifecycle } from '../../src/main/sessions/lifecycle'

function setup(): { wc: EventEmitter; closeAll: ReturnType<typeof vi.fn> } {
  const wc = new EventEmitter()
  const closeAll = vi.fn()
  bindSessionLifecycle(wc as never, { closeAll })
  return { wc, closeAll }
}

test('main-frame navigation closes all', () => {
  const { wc, closeAll } = setup()
  wc.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
  expect(closeAll).toHaveBeenCalledTimes(1)
})

test('same-document and sub-frame navigation ignored', () => {
  const { wc, closeAll } = setup()
  wc.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true })
  wc.emit('did-start-navigation', { isMainFrame: false, isSameDocument: false })
  expect(closeAll).not.toHaveBeenCalled()
})

test('render-process-gone closes all', () => {
  const { wc, closeAll } = setup()
  wc.emit('render-process-gone')
  expect(closeAll).toHaveBeenCalledTimes(1)
})
