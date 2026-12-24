type Doc = Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'>

/**
 * Calls `fn` now and every `ms` while the window can be seen. A minimized or hidden window
 * asks nothing; it is brought up to date the moment it is shown again.
 */
export function pollVisible(fn: () => void, ms: number, doc: Doc = document): () => void {
  let timer: ReturnType<typeof setInterval> | undefined
  const update = (): void => {
    clearInterval(timer)
    timer = undefined
    if (doc.visibilityState !== 'visible') return
    fn()
    timer = setInterval(fn, ms)
  }
  update()
  doc.addEventListener('visibilitychange', update)
  return () => {
    clearInterval(timer)
    doc.removeEventListener('visibilitychange', update)
  }
}
