import { useEffect, useRef, useState } from 'react'
import { Terminal } from '@xterm/xterm'
import { parseCast, type Cast } from '../cast'

interface Props {
  /** asciinema v2 text. */
  text: string
  onClose(): void
}

/** Pauses longer than this play as this long. */
const MAX_IDLE = 2

const fmt = (s: number): string =>
  `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

/** Replays an asciinema recording with its timing (speed and idle cap adjustable). */
export default function CastPlayer({ text, onClose }: Props): React.JSX.Element {
  const host = useRef<HTMLDivElement>(null)
  const [cast] = useState<Cast | null>(() => parseCast(text, MAX_IDLE))
  const [playing, setPlaying] = useState(true)
  const [speed, setSpeed] = useState(1)
  const [at, setAt] = useState(0)
  const [restart, setRestart] = useState(0)
  const ctl = useRef({ playing, speed })
  useEffect(() => {
    ctl.current = { playing, speed }
  })

  useEffect(() => {
    if (!cast || !host.current) return
    const t = new Terminal({
      cols: cast.width,
      rows: cast.height,
      disableStdin: true,
      convertEol: false,
      fontFamily: "'DejaVu Sans Mono', monospace",
      fontSize: 13,
      theme: { background: '#141414' }
    })
    t.open(host.current)
    let i = 0
    let clock = 0
    let last = performance.now()
    let timer: ReturnType<typeof setTimeout> | undefined
    const tick = (): void => {
      const now = performance.now()
      if (ctl.current.playing) clock += ((now - last) / 1000) * ctl.current.speed
      last = now
      while (i < cast.events.length && cast.events[i][0] <= clock) {
        const [, kind, data] = cast.events[i++]
        if (kind === 'o') t.write(data)
        else if (kind === 'r') {
          const m = /^(\d+)x(\d+)$/.exec(data)
          if (m) t.resize(Number(m[1]), Number(m[2]))
        }
      }
      setAt(Math.min(clock, cast.duration))
      if (i < cast.events.length) timer = setTimeout(tick, 16)
      else setPlaying(false)
    }
    tick()
    return () => {
      clearTimeout(timer)
      t.dispose()
    }
  }, [cast, restart])

  if (!cast) {
    return (
      <div className="logs-placeholder">
        This recording could not be read.{' '}
        <button className="link-button" onClick={onClose}>
          Back to the log
        </button>
      </div>
    )
  }
  const ended = at >= cast.duration
  return (
    <div className="cast-player" aria-label="Recording player">
      <div className="cast-controls">
        <button
          onClick={() => {
            if (ended) {
              setRestart((n) => n + 1)
              setPlaying(true)
            } else setPlaying((p) => !p)
          }}
        >
          {ended ? 'Replay' : playing ? 'Pause' : 'Play'}
        </button>
        <select
          className="field"
          aria-label="Speed"
          value={speed}
          onChange={(e) => setSpeed(Number(e.target.value))}
        >
          {[0.5, 1, 2, 4, 8].map((s) => (
            <option key={s} value={s}>
              {s}×
            </option>
          ))}
        </select>
        <span className="cast-time" role="status">
          {fmt(at)} / {fmt(cast.duration)}
        </span>
        <div className="progress cast-progress">
          <span style={{ width: `${cast.duration ? (at / cast.duration) * 100 : 100}%` }} />
        </div>
        <button onClick={onClose}>Close</button>
      </div>
      <div className="cast-screen" ref={host} />
    </div>
  )
}
