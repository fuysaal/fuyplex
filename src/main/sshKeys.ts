import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { utils } from 'ssh2'
import { connectSsh, type SshDeps, type SshTarget } from './sessions/ssh'
import type { KeyInfo } from '../shared/ipc'

export const isKeyName = (n: unknown): n is string =>
  typeof n === 'string' &&
  /^[A-Za-z0-9._-]{1,64}$/.test(n) &&
  !n.endsWith('.pub') &&
  n !== '.' &&
  n !== '..'

/** A comment safe inside single quotes in sh and in authorized_keys. */
export const isKeyComment = (c: unknown): c is string =>
  typeof c === 'string' && c.length <= 100 && /^[\w@.\- ]*$/.test(c)

/** Keys in `dir` (~/.ssh) that have both a private file and a .pub. */
export function listKeys(dir: string): KeyInfo[] {
  let names: string[]
  try {
    names = fs.readdirSync(dir)
  } catch {
    return []
  }
  const out: KeyInfo[] = []
  for (const pub of names.filter((n) => n.endsWith('.pub'))) {
    const name = pub.slice(0, -4)
    if (!names.includes(name)) continue
    try {
      const line = fs.readFileSync(path.join(dir, pub), 'utf8').trim().split('\n')[0]
      const [type, b64, ...comment] = line.split(/\s+/)
      if (!type || !b64) continue
      const fingerprint =
        'SHA256:' +
        createHash('sha256').update(Buffer.from(b64, 'base64')).digest('base64').replace(/=+$/, '')
      const priv = fs.readFileSync(path.join(dir, name))
      const parsed = utils.parseKey(priv)
      const encrypted =
        parsed instanceof Error ? /passphrase/i.test(parsed.message) : priv.includes('ENCRYPTED')
      out.push({ name, type, comment: comment.join(' '), fingerprint, publicKey: line, encrypted })
    } catch {
      /* unreadable: skipped */
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name))
}

/** Creates an ed25519 key pair in `dir`; existing files are never replaced. */
export function generateKey(
  dir: string,
  opts: { name: string; comment: string; passphrase: string | null }
): KeyInfo {
  if (!isKeyName(opts.name) || !isKeyComment(opts.comment)) throw new Error('INVALID_ARGS')
  const priv = path.join(dir, opts.name)
  if (fs.existsSync(priv) || fs.existsSync(priv + '.pub')) throw new Error('FS_EXISTS')
  fs.mkdirSync(dir, { recursive: true })
  // ssh2 now and then makes a public key it cannot read back; make another.
  let pair: { private: string; public: string } | null = null
  for (let i = 0; i < 10 && !pair; i++) {
    const k = opts.passphrase
      ? utils.generateKeyPairSync('ed25519', {
          comment: opts.comment,
          passphrase: opts.passphrase,
          cipher: 'aes256-ctr',
          rounds: 16
        })
      : utils.generateKeyPairSync('ed25519', { comment: opts.comment })
    if (!(utils.parseKey(k.public) instanceof Error)) pair = k
  }
  if (!pair) throw new Error('KEYGEN_FAILED')
  fs.writeFileSync(priv, pair.private, { flag: 'wx', mode: 0o600 })
  fs.writeFileSync(priv + '.pub', pair.public.trim() + '\n', { flag: 'wx' })
  const info = listKeys(dir).find((k) => k.name === opts.name)
  if (!info) throw new Error('KEYGEN_FAILED')
  return info
}

/**
 * sh script adding `line` to ~/.ssh/authorized_keys once, with the permissions
 * sshd insists on. Prints FUYPLEX_ADDED or FUYPLEX_PRESENT.
 */
export function installScript(line: string): string {
  const q = `'${line.replace(/'/g, "'\\''")}'`
  return [
    'umask 077',
    'mkdir -p "$HOME/.ssh" && touch "$HOME/.ssh/authorized_keys" || exit 1',
    `if grep -qxF ${q} "$HOME/.ssh/authorized_keys"; then echo FUYPLEX_PRESENT; else printf '%s\\n' ${q} >> "$HOME/.ssh/authorized_keys" && echo FUYPLEX_ADDED; fi`,
    'chmod 700 "$HOME/.ssh"; chmod 600 "$HOME/.ssh/authorized_keys"'
  ].join('\n')
}

/** Logs in to `target` (the usual host-key and password flow) and installs `line`. */
export function installKey(
  target: SshTarget,
  deps: SshDeps,
  line: string
): Promise<'added' | 'present'> {
  return new Promise((resolve, reject) => {
    let failure = 'the connection ended'
    let done = false
    const finish = (err: Error | null, v?: 'added' | 'present'): void => {
      if (done) return
      done = true
      if (err) reject(err)
      else resolve(v!)
      link.finish(null)
    }
    const link = connectSsh(target, deps, {
      info: () => {},
      error: (t) => {
        failure = t
      },
      ended: () => finish(new Error(failure)),
      ready: (client) => {
        client.exec('/bin/sh -s', (err, ch) => {
          if (err) return finish(err)
          let out = ''
          ch.on('data', (b: Buffer) => (out += b.toString()))
          ch.stderr.resume()
          ch.on('close', () => {
            if (out.includes('FUYPLEX_ADDED')) finish(null, 'added')
            else if (out.includes('FUYPLEX_PRESENT')) finish(null, 'present')
            else finish(new Error('the server did not accept the key'))
          })
          ch.end(installScript(line) + '\n')
        })
      }
    })
  })
}
