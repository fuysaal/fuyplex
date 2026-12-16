import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'

/**
 * xterm measures the cell size once when a terminal opens, so the bundled
 * terminal font must be loaded first. Never blocks start-up for more than 1 s.
 */
function loadTerminalFont(): Promise<unknown> {
  const fonts = ["14px 'DejaVu Sans Mono'", "bold 14px 'DejaVu Sans Mono'"]
  const load = Promise.all(fonts.map((f) => document.fonts.load(f))).catch(() => undefined)
  return Promise.race([load, new Promise((r) => setTimeout(r, 1000))])
}

// Errors of this window go to the local error report (main decides whether it is on).
window.addEventListener('error', (e) => {
  const err = e.error as Error | undefined
  window.fuyplex.reportError({ message: err?.message ?? e.message, stack: err?.stack })
})
window.addEventListener('unhandledrejection', (e) => {
  const r = e.reason as Error | undefined
  window.fuyplex.reportError({
    message: r instanceof Error ? r.message : String(e.reason),
    stack: r instanceof Error ? r.stack : undefined
  })
})

void loadTerminalFont().then(() => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>
  )
})
