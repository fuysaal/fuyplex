import { StringDecoder } from 'node:string_decoder'
import type { SerialSettings } from '../../shared/types'
import type { Session } from './types'

type SerialPortModule = typeof import('serialport')

/** The native module loads only when a serial port is used. */
function loadSerial(): SerialPortModule {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('serialport') as SerialPortModule
}

/** COM ports Windows reports (name and description). */
export async function listSerialPorts(): Promise<Array<{ path: string; label: string }>> {
  try {
    const ports = await loadSerial().SerialPort.list()
    return ports.map((p) => ({
      path: p.path,
      label: [p.path, p.friendlyName ?? p.manufacturer].filter(Boolean).join(' — ')
    }))
  } catch {
    return []
  }
}

/** A serial line (router console, microcontroller) as a terminal session. */
export function createSerialSession(path: string, s: SerialSettings): Session {
  const dataCbs: Array<(d: string) => void> = []
  const exitCbs: Array<(code: number | null) => void> = []
  const emit = (d: string): void => {
    if (d) for (const cb of dataCbs) cb(d)
  }
  let ended = false
  const end = (code: number | null): void => {
    if (ended) return
    ended = true
    for (const cb of exitCbs) cb(code)
  }
  const text = new StringDecoder('utf8')
  const { SerialPort } = loadSerial()
  const port = new SerialPort({
    path,
    baudRate: s.baudRate,
    dataBits: s.dataBits,
    parity: s.parity,
    stopBits: s.stopBits,
    autoOpen: false
  })
  port.on('data', (b: Buffer) => emit(text.write(b)))
  port.on('close', () => {
    emit('\r\n\x1b[2m[fuyplex] port closed\x1b[0m\r\n')
    end(0)
  })
  port.on('error', (err: Error) => emit(`\r\n\x1b[31m[fuyplex] ${err.message}\x1b[0m\r\n`))
  port.open((err) => {
    if (err) {
      const busy = /access denied|busy/i.test(err.message)
      emit(
        `\x1b[31m[fuyplex] could not open ${path}: ${busy ? 'in use by another program' : err.message}\x1b[0m\r\n`
      )
      end(null)
      return
    }
    emit(
      `\x1b[2m[fuyplex] ${path} open at ${s.baudRate} baud, ${s.dataBits}${s.parity[0].toUpperCase()}${s.stopBits}\x1b[0m\r\n`
    )
  })
  return {
    write: (d) => {
      if (!ended && port.isOpen) port.write(Buffer.from(d, 'utf8'))
    },
    resize: () => {},
    close: () => {
      if (port.isOpen) port.close(() => end(null))
      else end(null)
    },
    onData: (cb) => {
      dataCbs.push(cb)
    },
    onExit: (cb) => {
      exitCbs.push(cb)
    }
  }
}
