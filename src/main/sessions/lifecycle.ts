import type { SessionManager } from './manager'

interface NavDetails {
  isMainFrame: boolean
  isSameDocument: boolean
}

interface WebContentsLike {
  on(event: 'did-start-navigation', cb: (details: NavDetails) => void): unknown
  on(event: 'render-process-gone', cb: () => void): unknown
}

export function bindSessionLifecycle(
  wc: WebContentsLike,
  manager: Pick<SessionManager, 'closeAll'>
): void {
  wc.on('did-start-navigation', (d) => {
    if (d.isMainFrame && !d.isSameDocument) manager.closeAll()
  })
  wc.on('render-process-gone', () => manager.closeAll())
}
