/**
 * What a shell on a server is doing (its folder, whether the user became root in it) and
 * how to start another one like it. Pure: the scripts and parsers for ssh.ts and the tests.
 */

import type { Elevation } from '../../shared/types'
import { ESCAPES, findPrompt } from './cleanStart'

export type { Elevation }

/** Usable as a start folder: absolute, and safe inside single quotes in sh and fish. */
export const isRemoteDir = (p: unknown): p is string =>
  // eslint-disable-next-line no-control-regex
  typeof p === 'string' && p.startsWith('/') && p.length <= 4096 && !/['\\\x00-\x1f]/.test(p)

/** Name of the variable that marks this terminal's processes on the server. */
export const MARK_VAR = 'LC_FUYPLEX_TERM'

/**
 * sh script that describes the shell marked with `id`: its folder and the processes under
 * it. Linux /proc only; prints nothing elsewhere. Servers that refuse the mark (AcceptEnv)
 * run this under the same sshd process as the shell, so an only unmarked sibling is it.
 * Fed to `/bin/sh -s` so the user's own shell (fish, …) does not matter. A split waits for
 * it: a fixed number of processes, however many run on the server.
 */
export const shellStateCommand = (id: string): string =>
  [
    `v=${MARK_VAR}; k=1`,
    `m=$(grep -l -- "$v=${id}" /proc/[0-9]*/environ 2>/dev/null)`,
    `[ -n "$m" ] || { k=0; m=$(grep -l -- "$v=" /proc/[0-9]*/environ 2>/dev/null); }`,
    `m=$(echo "$m" | tr -c '0-9\\n' ' ' | tr '\\n' ' ')`,
    `o=$(cat /proc/[0-9]*/status 2>/dev/null | awk -v m="$m" -v k=$k -v me=$$ -v up="$PPID" '` +
      `/^Name:/{n=$2} /^Pid:/{p=$2} /^PPid:/{P[p]=$2;N[p]=n} /^Uid:/{U[p]=$3} ` +
      `END{c=split(m,a," ");for(i=1;i<=c;i++)M[a[i]]=1;t="";` +
      // The outermost marked process; the one of this connection before a daemon's.
      `if(k){for(i=1;i<=c;i++){p=a[i];if((p in P)&&!(P[p] in M)&&(t==""||P[p]==up))t=p}}` +
      // A file panel on the same connection is not the shell.
      `else{c=0;for(p in P)if(P[p]==up&&p!=me&&!(p in M)&&N[p]!~/^(sftp-server|sshd)/){c++;t=p}` +
      `if(c!=1)exit}` +
      `if(t=="")exit;` +
      `for(p in P){q=p;i=0;while((q in P)&&q!=t&&i<50){q=P[q];i++} ` +
      `if(q==t)print "P",p,P[p],U[p],N[p]} print "T",t}')`,
    `[ -n "$o" ] || exit 0`,
    `echo "$o"`,
    // The arguments of root's shells: one that runs a script is not at a prompt.
    `echo "$o" | while read -r t p q u n; do case "$t$u$n" in P0*sh) ` +
      `echo "A $p $(tr '\\000\\n' '  ' 2>/dev/null </proc/$p/cmdline)";; esac; done`,
    `echo "C $(readlink "/proc/\${o##*T }/cwd")"`
  ].join('\n')

export interface ShellState {
  /** Folder of the login shell; null when it cannot be told. */
  cwd: string | null
  /** The user became root in it: how, and the process id of root's shell. */
  root: { how: Elevation; pid: number } | null
}

const SHELL_NAME = /^-?(?:ba|da|a|z|k|mk|fi)?sh$/

/** Shell options that are followed by a value of their own. */
const WITH_VALUE = /^(?:--rcfile|--init-file|[-+][oO])$/

/** From its command line: a shell for a user to type in, not one that runs a script. */
function isInteractive(cmdline: string): boolean {
  const args = cmdline.trim().split(/ +/).slice(1)
  if (args.some((a) => /^-[a-zA-Z]*i[a-zA-Z]*$/.test(a))) return true
  return args.every((a, i) =>
    a.startsWith('-') || a.startsWith('+')
      ? !/^-[a-zA-Z]*c[a-zA-Z]*$/.test(a)
      : WITH_VALUE.test(args[i - 1] ?? '')
  )
}

/** Reads the output of shellStateCommand. */
export function parseShellState(out: string): ShellState | null {
  let top: number | null = null
  let cwd: string | null = null
  const kids = new Map<number, Array<{ pid: number; uid: number; name: string }>>()
  const runsScript = new Set<number>()
  for (const line of out.split('\n')) {
    if (line.startsWith('T ')) top = Number(line.slice(2))
    else if (line.startsWith('C ')) cwd = isRemoteDir(line.slice(2)) ? line.slice(2) : null
    else if (line.startsWith('A ')) {
      const m = /^A (\d+) (.*\S)/.exec(line)
      if (m && !isInteractive(m[2])) runsScript.add(Number(m[1]))
    } else {
      const m = /^P (\d+) (\d+) (\d+) (.+)$/.exec(line)
      if (!m) continue
      const list = kids.get(Number(m[2])) ?? []
      list.push({ pid: Number(m[1]), uid: Number(m[3]), name: m[4] })
      kids.set(Number(m[2]), list)
    }
  }
  if (top === null || !Number.isInteger(top) || top <= 0) return null
  // Nearest first: the first su/sudo on the way down, then root's first shell under it.
  const queue: Array<{ pid: number; how: Elevation | null }> = [{ pid: top, how: null }]
  const seen = new Set<number>()
  for (let at = queue.shift(); at; at = queue.shift()) {
    if (seen.has(at.pid)) continue
    seen.add(at.pid)
    for (const k of (kids.get(at.pid) ?? []).sort((a, b) => a.pid - b.pid)) {
      if (at.how && k.uid === 0 && SHELL_NAME.test(k.name) && !runsScript.has(k.pid))
        return { cwd, root: { how: at.how, pid: k.pid } }
      const how = at.how ?? (k.name === 'su' || k.name === 'sudo' ? k.name : null)
      queue.push({ pid: k.pid, how })
    }
  }
  return { cwd, root: null }
}

/**
 * Asks in English, as ASKS expects. sudo hands these on to root's shell, so the user's
 * character set stays: with LC_ALL=C root could not type or list a letter like ş.
 */
const ENGLISH_SUDO =
  'env LC_ALL= LC_CTYPE="${LC_ALL:-${LC_CTYPE:-$LANG}}" LC_MESSAGES=C sudo -p "[sudo] password for %p: " -i'

/** Printed when su or sudo is over: from there on it is the user's own shell. */
export const LEFT_ROOT = '\x1b]7717;user\x07'
const SAY_LEFT_ROOT = 'printf "\\033]7717;user\\007"; '

/**
 * Command that starts the user's login shell, in `dir` when given, as root when asked. It
 * carries the mark itself, for servers that refuse it as a variable. When becoming root
 * fails, or root's shell ends, the user's own shell is there.
 */
export function shellCommand(
  mark: string,
  start: { dir?: string | null; elevate?: Elevation | null }
): string {
  const dir = isRemoteDir(start.dir) ? start.dir : ''
  // Ctrl+C at the password question ends su or sudo only.
  const root =
    start.elevate === 'su'
      ? `trap : INT; env LC_ALL=C su -; trap - INT; ${SAY_LEFT_ROOT}`
      : start.elevate === 'sudo'
        ? `trap : INT; ${ENGLISH_SUDO}; trap - INT; ${SAY_LEFT_ROOT}`
        : ''
  return (
    `exec env ${MARK_VAR}=${mark} /bin/sh -c ` +
    `'[ -z "$1" ] || cd "$1" 2>/dev/null; ${root}exec "\${SHELL:-/bin/sh}" -l' sh '${dir}'`
  )
}

/** The question of su or sudo itself, not one of a program root's profile starts. */
const ASKS: Record<Elevation, RegExp> = {
  su: /(?:^|[\r\n])password[^\r\n]*:\s*$/i,
  sudo: /(?:^|[\r\n])\[sudo[^\r\n]*password[^\r\n]*:\s*$/i
}
/** Root's prompt. `$` is left out: that is the user's own shell after a failed su. */
const ROOT_PROMPT = /[#❯➜%][ \t]*$/

const ANSWER_MS = 20_000
const PROMPT_MS = 60_000
/** The question and the prompt are complete once nothing follows for this long. */
const ASK_QUIET_MS = 25
const PROMPT_QUIET_MS = 60

export interface Elevator {
  /** Output of the server. */
  output(text: string): void
  /** Keys of the user: from then on the password is theirs to type. */
  typed(data: string): void
  stop(): void
}

/** `asked`: fetching the password; `answered`/`unanswered`: sent, or left to the user. */
export type ElevatorEvent = 'asked' | 'answered' | 'unanswered'

/**
 * Follows a terminal that becomes root: answers the first password question with the saved
 * password (once, and only shortly after the start), then types `then` at root's prompt.
 */
export function createElevator(o: {
  how: Elevation
  secret: (() => Promise<string | null>) | null
  /** A function is asked at root's prompt; null = nothing to type. */
  then: string | null | (() => string | null)
  write: (d: string) => void
  on?: (e: ElevatorEvent) => void
  /** Root's prompt is there (true), or su is over without one (false). Called once. */
  done?: (root: boolean) => void
}): Elevator {
  let tail = ''
  let secret = o.secret
  let finished = false
  let stopped = false
  let onTyped: (() => void) | null = null
  let quiet: ReturnType<typeof setTimeout> | null = null
  const answerBy = Date.now() + ANSWER_MS
  const promptBy = Date.now() + PROMPT_MS
  const plain = (): string => tail.replace(ESCAPES, '')
  const asks = (): boolean => !!secret && Date.now() < answerBy && ASKS[o.how].test(plain())
  const finish = (root: boolean): void => {
    secret = null
    finished = true
    tail = ''
    if (quiet) clearTimeout(quiet)
    o.done?.(root)
  }
  const answer = (get: () => Promise<string | null>): void => {
    secret = null
    tail = ''
    let typedMeanwhile = false
    onTyped = () => (typedMeanwhile = true)
    o.on?.('asked')
    get().then(
      (s) => {
        if (stopped) return
        const send = s !== null && !typedMeanwhile
        o.on?.(send ? 'answered' : 'unanswered')
        if (send) o.write(s + '\r')
      },
      // No password: the question waits for the user.
      () => {
        if (!stopped) o.on?.('unanswered')
      }
    )
  }
  const look = (): void => {
    if (secret && asks()) return answer(secret)
    // Themed prompts end in anything, but the shell says that it reads a line. The user's own
    // shell does too, only after LEFT_ROOT.
    if (!ROOT_PROMPT.test(plain()) && !findPrompt(tail)?.sure) return
    // Root already, without a question: a later one is not for this password.
    const line = Date.now() >= promptBy ? null : typeof o.then === 'function' ? o.then() : o.then
    // The space keeps it out of the history of most shells.
    if (line !== null) o.write(` ${line}\r`)
    finish(true)
  }
  return {
    output: (text) => {
      if (stopped || finished) return
      if (quiet) clearTimeout(quiet)
      tail = (tail + text).slice(-8000)
      if (tail.includes(LEFT_ROOT)) return finish(false)
      quiet = setTimeout(look, asks() ? ASK_QUIET_MS : PROMPT_QUIET_MS)
    },
    typed: (d) => {
      // The terminal answers some questions of programs by itself (escape sequences).
      if (d.startsWith('\x1b')) return
      secret = null
      onTyped?.()
    },
    stop: () => {
      stopped = true
      secret = null
      if (quiet) clearTimeout(quiet)
    }
  }
}
