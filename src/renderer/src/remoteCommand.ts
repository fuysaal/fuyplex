/**
 * A command typed at the prompt of a local terminal that opens a shell somewhere else
 * (`docker exec -it web bash`, `ssh me@srv`): a split of that terminal runs it again, to
 * land in the same place. Only commands that are known to just open a shell count: one
 * that does work (`docker exec web rm x`, `ssh srv reboot`) must never run twice.
 *
 * Only what was typed at the local shell's own prompt counts (see HomePrompt). A server can
 * print any text, so what the screen shows may be its doing: such a command is only put at
 * the prompt of the split, for the user to run.
 */

/**
 * The command, the folder of the local shell it was given in, and whether the user typed
 * all of it (else it was read from the screen: history, completion).
 */
export type Inside = { command: string; cwd: string | null; typed: boolean }

/** Options a program takes: one-letter switches, one-letter with a value, and long ones. */
type Options = {
  on: string
  value: string
  long: readonly string[]
  longValue: readonly string[]
  /** Whether the one-letter option may have this value. */
  allows?: (letter: string, value: string) => boolean
}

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
/** `ssh -o` settings that only shape the connection. Others may run a program on this PC. */
const SSH_SETTINGS =
  /^(?:AddressFamily|Ciphers|Compression|ConnectionAttempts|ConnectTimeout|ForwardAgent|HostKeyAlgorithms|HostKeyAlias|HostName|IdentitiesOnly|IdentityFile|KexAlgorithms|LogLevel|MACs|PasswordAuthentication|Port|PreferredAuthentications|ProxyJump|PubkeyAcceptedAlgorithms|PubkeyAcceptedKeyTypes|PubkeyAuthentication|RequestTTY|ServerAliveCountMax|ServerAliveInterval|StrictHostKeyChecking|TCPKeepAlive|User|UserKnownHostsFile)(?:\s*=\s*|\s+)[^\s=-]\S*$/i
/**
 * Not -F (a config file can hold commands), -I (loads a library) and -E (writes a file).
 * The value of -J is one word: ssh starts a second ssh with it.
 */
const SSH: Options = {
  ...opts('46AaCgKkqtvXxYy', 'BbcDeiJLlmoPpRSw'),
  allows: (letter, value) =>
    letter === 'o' ? SSH_SETTINGS.test(value.trim()) : letter !== 'J' || /^[^\s-]\S*$/.test(value)
}
const WSL = opts('', 'du', '', 'distribution user cd shell-type')

/**
 * The words of a plain command line, or null when a shell would do more than split it, or
 * when shells disagree on where a word ends: then a word that looks harmless here could be
 * an option there. So no ' (a letter in cmd), no comma, ^ or %, "quoted text" only at the
 * end of a word, and \ only before a letter, a digit, _ . or ~ (as in a Windows path).
 */
function words(line: string): string[] | null {
  // eslint-disable-next-line no-control-regex
  if (/[;&|<>`$(){}*?!#,^%'\u2018-\u201f\x00-\x1f\x7f-\x9f]/.test(line)) return null
  if (/\\(?![\p{L}\p{N}_.~])/u.test(line)) return null
  const out: string[] = []
  const re = /\s*(?=\S)([^\s"]*)(?:"([^"]+)")?(?=\s|$)/gy
  let end = 0
  for (let m = re.exec(line); m; m = re.exec(line)) {
    out.push(m[1] + (m[2] ?? ''))
    end = re.lastIndex
  }
  if (line.slice(end).trim() !== '' || out.some((w) => w.startsWith('@'))) return null
  // A program or file on another computer (\\server\share), or an address of one.
  return out.some((w) => /[\\/]{2}/.test(w)) ? null : out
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
        const value = k === letters.length - 1 ? (w[i] ?? '') : letters.slice(k + 1)
        if (o.allows && !o.allows(letters[k], value)) return null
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
      if (i === null || i >= w.length) return false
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
  // Bash does not split on non-breaking spaces. Treat ambiguous boundaries as unsafe.
  if (/[^\S ]/.test(command)) return null
  const line = command.trim()
  if (line.length > 2000) return null
  const w = words(line)
  return w && opensShell(w) ? line : null
}
