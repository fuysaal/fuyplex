/**
 * A command typed at the prompt of a local terminal that opens a shell somewhere else
 * (`docker exec -it web bash`, `ssh me@srv`): a split of that terminal runs it again, to
 * land in the same place. Only commands that are known to just open a shell count: one
 * that does work (`docker exec web rm x`, `ssh srv reboot`) must never run twice.
 */

/** The command that was typed, and the folder of the local shell it was typed in. */
export type Inside = { command: string; cwd: string | null }

/** Options a program takes: one-letter switches, one-letter with a value, and long ones. */
type Options = { on: string; value: string; long: readonly string[]; longValue: readonly string[] }

const opts = (on: string, value: string, long = '', longValue = ''): Options => ({
  on,
  value,
  long: long.split(' '),
  longValue: longValue.split(' ')
})

const DOCKER = opts('', 'cHl', '', 'context host config log-level connection url')
const EXEC = opts(
  'itT',
  'euw',
  'interactive tty privileged',
  'env env-file user workdir detach-keys index'
)
const COMPOSE = opts('', 'fp', '', 'file project-name project-directory profile env-file')
const KUBE = opts(
  'itq',
  'nc',
  'stdin tty quiet insecure-skip-tls-verify',
  'namespace container context cluster user kubeconfig'
)
const SSH = opts('46AaCgKkqtvXxYy', 'BbcDEeFIiJLlmoPpRSw')
const WSL = opts('', 'du', '', 'distribution user cd shell-type')

/** The words of a plain command line, or null when a shell would do more than split it. */
function words(line: string): string[] | null {
  // eslint-disable-next-line no-control-regex
  if (/[;&|<>`$(){}*?!#\x00-\x1f\x7f-\x9f]/.test(line)) return null
  const out: string[] = []
  const re = /\s*((?:"[^"]*"|'[^']*'|[^\s"'])+)/gy
  let end = 0
  for (let m = re.exec(line); m; m = re.exec(line)) {
    out.push(m[1].replace(/"([^"]*)"|'([^']*)'/g, (_, a?: string, b?: string) => a ?? b ?? ''))
    end = re.lastIndex
  }
  return line.slice(end).trim() === '' ? out : null
}

/** Skips the options at `i`; null for one that is not known. */
function skip(w: string[], i: number, o: Options): number | null {
  for (; i < w.length && w[i].startsWith('-') && w[i] !== '-' && w[i] !== '--'; i++) {
    const long = /^--([^=]+)(=)?/.exec(w[i])
    if (long) {
      if (o.longValue.includes(long[1])) {
        if (!long[2]) i++
      } else if (!o.long.includes(long[1])) return null
      continue
    }
    const letters = w[i].slice(1)
    for (let k = 0; k < letters.length; k++) {
      if (o.value.includes(letters[k])) {
        if (k === letters.length - 1) i++ // the value is the next word
        break
      }
      if (!o.on.includes(letters[k])) return null
    }
  }
  return i <= w.length ? i : null
}

const program = (w: string | undefined): string =>
  (w ?? '')
    .replace(/^.*[\\/]/, '')
    .replace(/\.exe$/i, '')
    .toLowerCase()

/** Only a shell, started to be typed into. */
const isShell = (w: string[]): boolean =>
  /^(?:sh|bash|ash|dash|zsh|fish|ksh|pwsh|powershell|cmd)$/.test(program(w[0])) &&
  w.slice(1).every((a) => /^(?:-[il]+|--login|-NoLogo)$/i.test(a))

function opensShell(w: string[]): boolean {
  let i: number | null = 0
  if (w[0] === 'sudo' || w[0] === 'winpty') i = 1
  const name = program(w[i])
  i++
  switch (name) {
    case 'ssh':
      // One word after the options is the server; more would be a command to run there.
      i = skip(w, i, SSH)
      if (i === null || i >= w.length || /RemoteCommand/i.test(w.join(' '))) return false
      i = skip(w, i + 1, SSH)
      return i === w.length
    case 'wsl':
      i = skip(w, i, WSL)
      return i !== null && (i === w.length || (w[i] === '~' && i + 1 === w.length))
    case 'docker':
    case 'podman':
    case 'nerdctl':
    case 'docker-compose':
    case 'podman-compose': {
      if (name.endsWith('-compose')) i = skip(w, i, COMPOSE)
      else {
        i = skip(w, i, DOCKER)
        if (i !== null && w[i] === 'container') i++
        else if (i !== null && w[i] === 'compose') i = skip(w, i + 1, COMPOSE)
      }
      if (i === null || w[i] !== 'exec') return false
      i = skip(w, i + 1, EXEC)
      return i !== null && isShell(w.slice(i + 1))
    }
    case 'kubectl':
    case 'oc': {
      i = skip(w, i, KUBE)
      if (i === null || w[i] !== 'exec') return false
      i = skip(w, i + 1, KUBE)
      if (i === null || i >= w.length || w[i] === '--') return false
      i = skip(w, i + 1, KUBE)
      return i !== null && w[i] === '--' && isShell(w.slice(i + 1))
    }
    default:
      return false
  }
}

/** `command` when running it again only opens another shell in the same place, else null. */
export function reopens(command: string): string | null {
  const line = command.trim()
  if (line.length > 2000) return null
  const w = words(line)
  return w && opensShell(w) ? line : null
}
