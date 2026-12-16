import { allows } from '../../shared/license'
import { licenseMessage } from './licenseText'
import { useCallback, useEffect, useRef, useState } from 'react'
import { parseMacro, runMacro } from '../../shared/macro'
import type { Snippet } from '../../shared/types'
import type { PaneHandle } from './components/TerminalPane'

export interface MacroState {
  /** Snippet whose macro is running, or null. */
  running: string | null
  /** A macro waiting for an answer (ask:). */
  asking: { label: string; answer(v: string | null): void } | null
  /** Last result line (an error or "stopped"), cleared on the next run. */
  status: { error: boolean; text: string } | null
  run(s: Snippet): void
  stop(): void
}

/**
 * Snippets from the palette and the button bar: plain ones are typed (with
 * Enter when set); macros run step by step against the focused terminal.
 */
export function useMacro(target: {
  type(data: string): void
  focused(): PaneHandle | null
}): MacroState {
  const [running, setRunning] = useState<string | null>(null)
  const [asking, setAsking] = useState<MacroState['asking']>(null)
  const [status, setStatus] = useState<MacroState['status']>(null)
  const cancelled = useRef(false)
  const busy = useRef(false)
  const t = useRef(target)
  useEffect(() => {
    t.current = target
  })
  const macrosAllowed = useRef(true)
  useEffect(() => {
    void window.fuyplex.licenseGet().then(
      (st) => (macrosAllowed.current = allows(st.tier, 'macros')),
      () => {}
    )
  }, [])

  const run = useCallback((s: Snippet): void => {
    setStatus(null)
    if (!s.macro) {
      t.current.type(s.command + (s.run ? '\r' : ''))
      return
    }
    if (busy.current) return
    if (!macrosAllowed.current) {
      setStatus({ error: true, text: licenseMessage('LICENSE_REQUIRED')! })
      return
    }
    const parsed = parseMacro(s.command)
    const pane = t.current.focused()
    if (!parsed.ok || !pane) {
      setStatus({
        error: true,
        text: parsed.ok ? 'No terminal to run it in' : `Line ${parsed.line}: ${parsed.error}`
      })
      return
    }
    busy.current = true
    cancelled.current = false
    setRunning(s.id)
    void runMacro(parsed.steps, {
      write: (d) => t.current.type(d),
      onOutput: (cb) => pane.onOutput(cb),
      ask: (label) =>
        new Promise((resolve) =>
          setAsking({
            label,
            answer: (v) => {
              setAsking(null)
              resolve(v)
            }
          })
        ),
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      cancelled: () => cancelled.current
    }).then((r) => {
      busy.current = false
      setRunning(null)
      setAsking(null)
      if (r === 'cancelled') setStatus({ error: false, text: `${s.name}: stopped` })
      else if (r !== 'done') setStatus({ error: true, text: `${s.name}: ${r}` })
    })
  }, [])

  const stop = useCallback((): void => {
    cancelled.current = true
    setAsking((a) => {
      a?.answer(null)
      return null
    })
  }, [])

  return { running, asking, status, run, stop }
}
