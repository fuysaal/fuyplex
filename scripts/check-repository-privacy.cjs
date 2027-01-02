// Repository-only privacy guard. It never contacts a service or prints matched values.
// Scope: the current checkout (including non-ignored untracked files), not past commits.
const { execFileSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

// Exact, synthetic fixture fingerprints, bound to rule and file. Do not add real secrets here.
const ALLOWED = new Set([
  'tests/e2e/backup.spec.ts|literal-secret|e9188a53f07dc4a41e0f75bdbe1836db468824446509d906296290f85727c944',
  'tests/e2e/containers.spec.ts|literal-secret|9764411bbf289e9d1a905d61de4c19f28385eb024df88560e9cb2942bf69fdaa',
  'tests/e2e/errors.spec.ts|credential-url|ec6a9b050e67284a11172468d2165a37d1704c73a9f7c4610c7616ceaf17e559',
  'tests/e2e/hosts.spec.ts|literal-secret|0f49ce028f84d3fd467428516b7816e2e85fbb7b92df445f0e33b8db55a6f8e1',
  'tests/e2e/leak.spec.ts|literal-secret|2106d3e050d07f79e6bd01b679f272fcafd4afd05d2731b7d49f5747b2e85bb2',
  'tests/e2e/local-cli.spec.ts|literal-secret|97bbf3c5b0373dad96f853ab056e1323385a84af43e53a57b25bdbcd325468b2',
  'tests/e2e/pwmanager.spec.ts|literal-secret|e5010ef86c3e921232612fa17cf47efc4072ebe741b0c4ef1dc5d8f3c8b3e9da',
  'tests/e2e/remote-root.spec.ts|literal-secret|5f4f1d398811eabd30c973e1355cce0587fa19d82170d062fdbc8894aa4083f5',
  'tests/e2e/sftp.spec.ts|personal-home|0b07a86e3ebebfa84132134c632dab9c2a341b32203ab6b03169bbe42c648abe',
  'tests/e2e/sftp.spec.ts|personal-home|9b4d7df887be8ea185887f6102eee218b344244a3158a0b7c7a10846cce3dd17',
  'tests/e2e/systemssh.spec.ts|literal-secret|a87a65cc5505f63e3373846ea1cdfc0fa2f7405ff4360e88806ca7bc173a4a57',
  'tests/e2e/tabs.spec.ts|literal-secret|1e30f2eca9daa9a12f306185d8c302aca25b3b76eb412592996d0fe3fcf49402',
  'tests/e2e/transfer.spec.ts|literal-secret|5f4f1d398811eabd30c973e1355cce0587fa19d82170d062fdbc8894aa4083f5',
  'tests/e2e/windows.spec.ts|literal-secret|1e30f2eca9daa9a12f306185d8c302aca25b3b76eb412592996d0fe3fcf49402',
  'tests/helpers/sftpServer.ts|personal-home|c0bd14e65ed265f29481b401480575c070af818a040f4baabca6cfa37b83f657',
  'tests/unit/backup.test.ts|literal-secret|76e5683463b6881df981bb03382199688fa4c19c1997c24893627b5fdb38913d',
  'tests/unit/backup.test.ts|literal-secret|7e4740a5b29fb071b682d35178fe51788a1a37f529d841ae38fd41d511ff75c5',
  'tests/unit/backup.test.ts|literal-secret|fabe75284d760af7090505f0e9d35e1cc8932ad09d01043ab808e374ddcb0287',
  'tests/unit/backup.test.ts|personal-home|2fc882bacb64698bb8ddd08dc3b143c4f25ee2f2aa7c257a7389d483abecd00f',
  'tests/unit/backup.test.ts|personal-home|6ee2e27bc87b06ac55533d8776bdce172f10296d6da22d62d19e1407fda2bf8c',
  'tests/unit/backup.test.ts|personal-home|d31a0d00d7f0c994da66352dcec58e110f1a3217ecf9ffe033853c5ad940ddb7',
  'tests/unit/backup.test.ts|personal-home|eadadd2e817eba3843ed169c02108d0d2bf710d36a583497a33f16e1cc6531a8',
  'tests/unit/cli.test.ts|literal-secret|cf8a6ca551cb669eb2c5fea4dd9a53084edb9cdc15261bf71d2b4e2d81f1c97d',
  'tests/unit/cli.test.ts|literal-secret|d213c2f198aa3e8f752d1fc2728b73b2574304acfbd321dbcc8ef6b45f06dd60',
  'tests/unit/cli.test.ts|literal-secret|e647b25848ae28b50eb805fea79f92689156bbb373db46544bf17d212b0d1f54',
  'tests/unit/cliMailbox.test.ts|literal-secret|e4b004c13cd2da649f2bef72bda278c0136a51782a9fb36b170be59ca0b7b4dc',
  'tests/unit/errorLog.test.ts|credential-url|c94680dfe05cd72e0ababc4bdf01b90b36b255f2463b491bd608feab6f0bbf60',
  'tests/unit/errorLog.test.ts|credential-url|ec6a9b050e67284a11172468d2165a37d1704c73a9f7c4610c7616ceaf17e559',
  'tests/unit/fileLinks.test.ts|personal-home|597d6454c7967f10e561c4afbd099379f1dedc3041ba1d40a8110ca7b590a9e9',
  'tests/unit/hosts.test.ts|literal-secret|8dfe7bc61e9c236e0e06057b3cec7b0a69198159c6dda124b1589776ea127119',
  'tests/unit/keyPath.test.ts|personal-home|47c52dbea63bd7991b2fb087a87a24a2ef3d307def0950e7a5fd1cc0a38fca37',
  'tests/unit/keyPath.test.ts|personal-home|597d6454c7967f10e561c4afbd099379f1dedc3041ba1d40a8110ca7b590a9e9',
  'tests/unit/projects.test.ts|github-token|ba94fef946060f5e556722d1f1f4e5e6de65a57de8a3f830c8f130b58031e523',
  'tests/unit/pwmanager.test.ts|credential-url|0c56828a963b1846cbd5ecbe5a62e9480bb7698e490fc1a7e876df7a6bf0bb09',
  'tests/unit/pwmanager.test.ts|literal-secret|afe2ba098a24d9a95587c609814dacf786145e073d59ca44564c9d62ada32356',
  'tests/unit/rdp.test.ts|literal-secret|93221df91559cfc39b14d6fdc1df6c0c6cdaaf7e656b4076ecf00245158e1a25',
  'tests/unit/rdp.test.ts|literal-secret|94a675ea12532f3bf95d24749645a4955f066aa4dcf95dc329a10d54c713c723',
  'tests/unit/redactScope.test.ts|aws-access-key|1a5d44a2dca19669d72edf4c4f1c27c4c1ca4b4408fbb17f6ce4ad452d78ddb3',
  'tests/unit/redactScope.test.ts|bearer-token|dd9beb487c00b9086de42cde9d3914d85542b96ec416bd0a25e539099a8950c2',
  'tests/unit/redactScope.test.ts|credential-url|58d59b1563ed9c090e20e81bccc84dcfc606f415926bcee40a0ed62faef97608',
  'tests/unit/redactScope.test.ts|github-token|ba94fef946060f5e556722d1f1f4e5e6de65a57de8a3f830c8f130b58031e523',
  'tests/unit/redactScope.test.ts|literal-secret|e36015a22be0e32944092891240563d0473951ff36eed692f63e6177ba462236',
  'tests/unit/redactScope.test.ts|private-key|953a38ce827cadd0d3f5445009cac70d828014ca19aa3fead2be201bb88bf3a0',
  'tests/unit/sessionLog.test.ts|github-token|ba94fef946060f5e556722d1f1f4e5e6de65a57de8a3f830c8f130b58031e523',
  'tests/unit/sftp.test.ts|personal-home|0b89abec785e3eacb804f7413bf81b9bf6e5b33fbc773649843bbdd57769de35',
  'tests/unit/sftp.test.ts|personal-home|125b5a6c41a3d370d83c434e0de4244aca73d23bdac6de1042b496bc5e185b38',
  'tests/unit/sftp.test.ts|personal-home|27ad05d04c5e9b1b7573fcc381cd8b6ba404a56db9c5621179d167739cbf89a1',
  'tests/unit/sftp.test.ts|personal-home|53389b039976170b756a77956a0ba48222fed5889ac6f0ecf25ffcc8a4e98c72',
  'tests/unit/sftp.test.ts|personal-home|68e222f82a25c64763b6e58a71026e0a9b647e4a3d16d069363b27442c364489',
  'tests/unit/sftp.test.ts|personal-home|899a2d19add148ec371496e78d09f5a7007beda0b761a6174bf14a88e915ea45',
  'tests/unit/sftp.test.ts|personal-home|a069873e44748036cabd3c48333cdba77d4b790d488f7174eddc6bc361b75a97',
  'tests/unit/sftp.test.ts|personal-home|d9a5035adbf25618b590850ab405929d0dc488f031a3a61ff98b48fff3748944',
  'tests/unit/sftp.test.ts|personal-home|f72446c47730ad7748757906a424f1b51a1387539e2da753720959dff49e4b04',
  'tests/unit/sftp.test.ts|personal-home|ffbd86707a3e61e29d4a3c5b0c30e647c7d4a2f239b7d1f4622cd3849497352b',
  'tests/unit/sftpPaths.test.ts|personal-home|29ce385229e85f719e0ffb9fe7d6bdc8dcbd1be3e9ad021bc68fab4c14eb4eb9',
  'tests/unit/ssh.test.ts|literal-secret|ec4b30093d1fa0a26b119d4c0beede6719751e5b05ccc5293035f01ce4628de7',
  'tests/unit/ssh.test.ts|personal-home|612b6fc44e3094a36043870b929ac5fb00daf8513229001e92a639fb827cac26',
  'tests/unit/systemSsh.test.ts|literal-secret|53bfa2b22e7c6ed154f9e233db4685a70669eea6b04a334a24813c2cf04a1961',
  'tests/unit/systemSsh.test.ts|literal-secret|548310cabb1fc18dcd39d1a334a81241e783956e02913f709adc50d0b97bab8a',
  'tests/unit/systemSsh.test.ts|literal-secret|881e18ff2413ffe4c35c81d1248a21bfd7f898f2cfc5af0c514cfd4ad8f8c160',
  'tests/unit/systemSsh.test.ts|literal-secret|8ad8edcc9fd14ce0c8938ba5f7599d6e42d65fb6adc802d2e88c0ee7aab6a59f',
  'tests/unit/systemSsh.test.ts|personal-home|597d6454c7967f10e561c4afbd099379f1dedc3041ba1d40a8110ca7b590a9e9'
])

const forbiddenPath =
  /(?:^|\/)(?:\.env(?:$|\.(?!example$|sample$|template$)[^/]+$)|\.npmrc$|\.pypirc$|codex-global-instructions\.txt$|AGENTS\.md$|CLAUDE\.md$|DURUM\.md$|\.claude\/|tests\/tour\/|id_(?:rsa|dsa|ecdsa|ed25519)(?!\.pub$)(?:\.|$)|known_hosts$|authorized_keys$|hosts\.json$|rdp-credentials\.json$|[^/]+\.(?:pem|key|p12|pfx|kdbx|rdp|log|sqlite|db|bak)$)/i

// Deliberately conservative, recognizable credential shapes. Generic secrets and encoded
// data cannot be recognized reliably; this is a guardrail, not a complete secret scanner.
const rules = [
  [
    'personal-home',
    /(?:[a-z]:[\\/]+users[\\/]+|\/[a-z]\/users\/|\/users\/|\/home\/)([\p{L}\p{N}_.-]+)/giu
  ],
  ['github-token', /\b(?:gh[pousr]_[a-z0-9]{30,255}|github_pat_[a-z0-9_]{35,255})\b/gi],
  ['aws-access-key', /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g],
  ['google-key', /\bAIza[0-9A-Za-z_-]{35}\b|\bya29\.[0-9A-Za-z_-]{20,}\b/g],
  [
    'service-token',
    /\b(?:xox[baprs]-[A-Za-z0-9-]{15,}|glpat-[A-Za-z0-9_-]{16,}|npm_[A-Za-z0-9]{24,}|sk-(?:proj-)?[A-Za-z0-9_-]{25,}|sk_live_[A-Za-z0-9]{16,}|rk_live_[A-Za-z0-9]{16,}|SG\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,})\b/g
  ],
  ['jwt', /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{10,}\b/g],
  [
    'private-key',
    /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----(?:[\s\S]{0,100000}?-----END (?:[A-Z ]+ )?PRIVATE KEY-----|)|PuTTY-User-Key-File-[123]:/g
  ],
  [
    'credential-url',
    /(?:https?|ssh|sftp|ftp|mysql|postgres(?:ql)?|mongodb(?:\+srv)?|redis):\/\/[^/\s:@]{1,80}:[^/\s@]{1,120}@[^/\s"'(),;]+/gi
  ],
  [
    'literal-secret',
    /\b(?:password|passwd|passphrase|secret(?:key)?|api[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret|private[_-]?key)\b\s*[:=]\s*["'\x60]([^"'\x60\r\n]{6,300})["'\x60]/gi
  ],
  ['bearer-token', /\bAuthorization:\s*Bearer\s+([A-Za-z0-9._~-]{20,})\b/gi]
]

// The UI and docs deliberately use generic home examples. Additional exact fixture matches
// are pinned by fingerprint below; arbitrary paths in tests are not exempt.
const genericHomes = new Set(['me', 'you', 'test-user', 'user', 'username', 'public', 'default'])
function fingerprint(value) {
  return createHash('sha256').update(value).digest('hex')
}

function scanText(file, text) {
  text = text.replace(/\r\n/g, '\n')
  const findings = []
  for (const [rule, pattern] of rules) {
    for (const match of text.matchAll(pattern)) {
      if (rule === 'personal-home' && genericHomes.has(match[1].toLowerCase())) continue
      // Ignore only the single UI labels in their exact source file, not password values generally.
      if (
        rule === 'literal-secret' &&
        file === 'src/renderer/src/components/HostEditor.tsx' &&
        ['Password', 'Saved password'].includes(match[1])
      )
        continue
      const key = file + '|' + rule + '|' + fingerprint(match[0])
      if (ALLOWED.has(key)) continue
      findings.push({ rule, line: text.slice(0, match.index).split('\n').length, key })
    }
  }
  return findings
}

function scanFile(root, file) {
  if (scanText(file, file).length) return [{ rule: 'sensitive-filename', line: 1 }]
  if (forbiddenPath.test(file)) return [{ rule: 'private-file', line: 1 }]
  const absolute = path.resolve(root, file)
  const rel = path.relative(root, absolute)
  if (rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel))
    return [{ rule: 'outside-checkout', line: 1 }]
  // Never follow a tracked link to local private data.
  const stat = fs.lstatSync(absolute)
  if (!stat.isFile() || stat.isSymbolicLink()) return [{ rule: 'non-regular-file', line: 1 }]
  const resolved = path.relative(fs.realpathSync(root), fs.realpathSync(absolute))
  if (resolved === '..' || resolved.startsWith('..' + path.sep) || path.isAbsolute(resolved))
    return [{ rule: 'outside-checkout', line: 1 }]
  const data = fs.readFileSync(absolute)
  const text =
    data[0] === 0xff && data[1] === 0xfe ? data.toString('utf16le') : data.toString('utf8')
  return scanText(file, text)
}

function scanRepository(root) {
  const list = execFileSync(
    'git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
    {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024
    }
  )
  const files = [...new Set(list.split('\0').filter(Boolean))]
  const findings = []
  for (const file of files) {
    try {
      for (const finding of scanFile(root, file)) findings.push({ file, ...finding })
    } catch {
      findings.push({ file, rule: 'unreadable-file', line: 1 })
    }
  }
  return { files: files.length, findings }
}

if (require.main === module) {
  try {
    const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim()
    const result = scanRepository(root)
    for (const { file, rule, line } of result.findings) {
      // JSON encoding prevents control characters/CI commands embedded in a filename.
      console.error(
        JSON.stringify({
          file: rule === 'sensitive-filename' ? '[redacted filename]' : file,
          line,
          rule
        })
      )
    }
    console.log(
      'Repository privacy: ' + result.files + ' files, ' + result.findings.length + ' findings.'
    )
    if (result.findings.length) process.exitCode = 1
  } catch {
    console.error('Repository privacy check failed to complete.')
    process.exitCode = 1
  }
}

module.exports = { scanText, scanFile, scanRepository }
