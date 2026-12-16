import { useRef, useState } from 'react'
import { isDangerous, parseAgentReply, plainOutput } from '../../../shared/ai'
import { looksLikePrompt } from '../commandLog'
import { licenseMessage } from '../licenseText'

export interface AgentPane {
  write(data: string): void
  onOutput(cb: (data: string) => void): () => void
}

interface Step {
  thought: string
  command: string
  state: 'proposed' | 'running' | 'ran' | 'skipped'
  output: string
}

const MAX_STEPS = 10
const MAX_TRANSCRIPT = 7000

/** Runs `command` in the pane and returns its output once the prompt is back. */
function runIn(pane: AgentPane, command: string): Promise<string> {
  return new Promise((resolve) => {
    let raw = ''
    let idle: ReturnType<typeof setTimeout> | null = null
    const done = (): void => {
      stop()
      clearTimeout(cap)
      if (idle) clearTimeout(idle)
      // Drop the echoed command line itself.
      const text = plainOutput(raw)
      const lines = text.split('\n')
      const start = lines.findIndex((l) => l.includes(command.slice(0, 40)))
      const out = lines.slice(start >= 0 ? start + 1 : 0)
      // ...and the prompt that came back.
      while (
        out.length &&
        (out[out.length - 1].trim() === '' || looksLikePrompt(out[out.length - 1]))
      )
        out.pop()
      resolve(out.join('\n').trim())
    }
    const stop = pane.onOutput((d) => {
      raw += d
      if (idle) clearTimeout(idle)
      const last = plainOutput(raw, 400).split('\n').pop() ?? ''
      idle = setTimeout(done, looksLikePrompt(last) ? 500 : 4000)
    })
    const cap = setTimeout(done, 120_000)
    pane.write(command + '\r')
  })
}

export default function AgentPanel({
  shell,
  production,
  confirmRisky,
  pane
}: {
  shell: string
  production: boolean
  confirmRisky: boolean
  pane(): AgentPane | null
}): React.JSX.Element {
  const [goal, setGoal] = useState('')
  const [steps, setSteps] = useState<Step[]>([])
  const [summary, setSummary] = useState<string | null>(null)
  const [thinking, setThinking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [edit, setEdit] = useState<string | null>(null)
  const stopped = useRef(false)

  const transcript = (list: Step[]): string => {
    let body = ''
    list.forEach((s, i) => {
      body +=
        `\nStep ${i + 1} command: ${s.command}\n` +
        (s.state === 'skipped'
          ? 'The person chose not to run it.\n'
          : `Output:\n${s.output || '(no output)'}\n`)
    })
    if (body.length > MAX_TRANSCRIPT) body = '…' + body.slice(-MAX_TRANSCRIPT)
    return `Goal: ${goal.trim()}\n${body}\nWhat is the next step?`
  }

  /** Asks for the end now: a summary of what the steps showed. */
  const finish = (): void => {
    const ran = steps.filter((s) => s.state !== 'proposed')
    setSteps(ran)
    setThinking(true)
    setError(null)
    const text = transcript(ran).replace(
      /What is the next step\?$/,
      'Stop here. Reply with {"done": true, "summary": "..."} saying what the steps found.'
    )
    window.fuyplex.aiAsk({ mode: 'agent', text, shell }).then(
      (reply) => {
        setThinking(false)
        const r = parseAgentReply(reply)
        setSummary(r.kind === 'done' ? r.summary : r.kind === 'bad' ? r.text : 'No summary.')
      },
      () => {
        setThinking(false)
        setError('The local AI did not answer.')
      }
    )
  }

  const ask = (list: Step[]): void => {
    if (stopped.current) return
    if (list.length >= MAX_STEPS) {
      setSummary(`Stopped after ${MAX_STEPS} steps. Start again with a narrower goal.`)
      return
    }
    setThinking(true)
    setError(null)
    window.fuyplex.aiAsk({ mode: 'agent', text: transcript(list), shell }).then(
      (reply) => {
        setThinking(false)
        if (stopped.current) return
        const r = parseAgentReply(reply)
        if (r.kind === 'done') setSummary(r.summary)
        else if (r.kind === 'step') setSteps([...list, { ...r, state: 'proposed', output: '' }])
        else setError('The model did not answer with a step. Try again or rephrase the goal.')
      },
      (e: unknown) => {
        setThinking(false)
        const code = e instanceof Error ? e.message : ''
        setError(
          licenseMessage(code) ??
            (code === 'AI_NOT_RUNNING'
              ? 'Ollama is not running on this PC.'
              : 'The local AI did not answer.')
        )
      }
    )
  }

  const start = (): void => {
    stopped.current = false
    setSteps([])
    setSummary(null)
    ask([])
  }

  const run = async (i: number): Promise<void> => {
    const p = pane()
    if (!p) return setError('No terminal to run it in.')
    const command = (edit ?? steps[i].command).trim()
    if (!command) return
    const risky = confirmRisky && isDangerous(command)
    if (
      (risky || production) &&
      !window.confirm(
        (production ? 'This terminal is a PRODUCTION host.\n' : '') +
          (risky ? 'This command can delete data or stop something.\n' : '') +
          `\n${command}\n\nRun it?`
      )
    )
      return
    setEdit(null)
    const running = steps.map((s, j) =>
      j === i ? { ...s, command, state: 'running' as const } : s
    )
    setSteps(running)
    const output = await runIn(p, command)
    const next = running.map((s, j) => (j === i ? { ...s, state: 'ran' as const, output } : s))
    setSteps(next)
    ask(next)
  }

  const skip = (i: number): void => {
    const next = steps.map((s, j) => (j === i ? { ...s, state: 'skipped' as const } : s))
    setSteps(next)
    setEdit(null)
    ask(next)
  }

  const current = steps.findIndex((s) => s.state === 'proposed')
  const busy = thinking || steps.some((s) => s.state === 'running')
  return (
    <div className="agent">
      <p className="hint">
        Describe a goal. The model proposes one command at a time; nothing runs until you press Run,
        and you can edit or skip each step. Up to {MAX_STEPS} steps.
      </p>
      <div className="agent-goal">
        <input
          className="field"
          aria-label="Goal"
          placeholder="e.g. find why the web server on this host does not answer on port 443"
          value={goal}
          onChange={(e) => setGoal(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && goal.trim() && !busy) start()
          }}
        />
        <button type="button" className="primary" disabled={!goal.trim() || busy} onClick={start}>
          {steps.length || summary ? 'Start over' : 'Start'}
        </button>
        {!busy && current >= 0 && steps.some((s) => s.state === 'ran') && (
          <button type="button" onClick={finish}>
            Finish &amp; summarize
          </button>
        )}
        {(busy || current >= 0) && (
          <button
            type="button"
            onClick={() => {
              stopped.current = true
              setThinking(false)
              setSteps((l) => l.filter((s) => s.state !== 'proposed'))
              setSummary('Stopped.')
            }}
          >
            Stop
          </button>
        )}
      </div>
      <ol className="agent-steps">
        {steps.map((s, i) => (
          <li key={i} className={'agent-step ' + s.state} aria-label={`Step ${i + 1}`}>
            {s.thought && <div className="agent-thought">{s.thought}</div>}
            {i === current && edit !== null ? (
              <input
                className="field mono"
                aria-label="Edit command"
                value={edit}
                onChange={(e) => setEdit(e.target.value)}
              />
            ) : (
              <code className="ai-command">{s.command}</code>
            )}
            {i === current && (
              <div className="dialog-actions start">
                <button type="button" className="primary" onClick={() => void run(i)}>
                  Run
                </button>
                <button type="button" onClick={() => setEdit(edit === null ? s.command : null)}>
                  {edit === null ? 'Edit' : 'Cancel edit'}
                </button>
                <button type="button" onClick={() => skip(i)}>
                  Skip
                </button>
                {isDangerous(edit ?? s.command) && (
                  <span className="form-error">Can delete data or stop something</span>
                )}
              </div>
            )}
            {s.state === 'running' && <div className="hint">Running…</div>}
            {s.state === 'skipped' && <div className="hint">Skipped</div>}
            {s.state === 'ran' && <pre className="agent-output">{s.output || '(no output)'}</pre>}
          </li>
        ))}
      </ol>
      {thinking && (
        <p className="hint" role="status">
          Thinking…
        </p>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {summary !== null && (
        <div className="agent-summary" aria-label="Agent summary">
          {summary}
        </div>
      )}
    </div>
  )
}
