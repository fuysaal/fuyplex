const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { test } = require('node:test')
const { scanFile, scanRepository, scanText } = require('./check-repository-privacy.cjs')

// Generate synthetic strings at runtime so the guard also scans its own tests.
const token = ['ghp_', 'AbCdEf0123456789'.repeat(3)].join('')
const home = (segments) => segments.join('/')
const samplePassword = ['password', ': "', 'made-up-passphrase', '"'].join('')

test('detects credential shapes, absolute home paths and quoted passwords', () => {
  const samples = [
    ['github-token', token],
    ['aws-access-key', ['AKIA', '0123456789ABCDEF'].join('')],
    [
      'private-key',
      [
        '-----BEGIN ',
        'OPENSSH PRIVATE KEY-----',
        '\nmade-up\n',
        '-----END ',
        'OPENSSH PRIVATE KEY-----'
      ].join('')
    ],
    ['credential-url', ['https:', '//user:', 'made-up@', 'service.invalid/'].join('')],
    ['literal-secret', samplePassword],
    ['personal-home', home(['C:', 'Users', 'some-person', 'work'])],
    ['personal-home', ['D:', '\\\\Users\\\\', 'personal-name', '\\\\project'].join('')],
    ['personal-home', home(['', 'home', 'personal-name', 'project'])],
    ['personal-home', home(['', 'Users', 'personal-name', 'project'])]
  ]
  for (const [rule, sample] of samples) {
    assert.ok(
      scanText('tests/new.spec.ts', sample).some((f) => f.rule === rule),
      rule
    )
  }
})

test('allows generic examples; an existing fixture exception is not global', () => {
  assert.deepEqual(scanText('README.md', home(['C:', 'Users', 'me', 'file'])), [])
  const dummy = ['ghp_', 'a'.repeat(36)].join('')
  assert.deepEqual(scanText('tests/unit/projects.test.ts', dummy), [])
  assert.ok(scanText('tests/new.spec.ts', dummy).some((f) => f.rule === 'github-token'))
  assert.ok(scanText('tests/unit/projects.test.ts', token).some((f) => f.rule === 'github-token'))
})

test('a private filename is rejected without reading it', () => {
  assert.equal(scanFile('.', 'codex-global-instructions.txt')[0].rule, 'private-file')
  assert.equal(scanFile('.', 'tests/tour/notes.txt')[0].rule, 'private-file')
  assert.equal(scanFile('.', '.env.local')[0].rule, 'private-file')
  assert.equal(scanFile('.', 'keys/id_ed25519')[0].rule, 'private-file')
  assert.equal(scanFile('.', '../unrelated.txt')[0].rule, 'outside-checkout')
})

test('repository entry point fails and redacts values even in already tracked ignored files', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-privacy-'))
  const script = path.join(__dirname, 'check-repository-privacy.cjs')
  try {
    const git = (...args) => execFileSync('git', args, { cwd: directory, stdio: 'ignore' })
    git('init', '-q')
    fs.writeFileSync(path.join(directory, '.gitignore'), 'codex-global-instructions.txt\n')
    fs.writeFileSync(path.join(directory, 'codex-global-instructions.txt'), 'synthetic local notes')
    fs.writeFileSync(path.join(directory, 'notes.txt'), token)
    assert.equal(scanRepository(directory).findings.length, 1)
    git('add', '-f', 'codex-global-instructions.txt')
    assert.equal(scanRepository(directory).findings.length, 2)
    assert.throws(
      () => execFileSync(process.execPath, [script], { cwd: directory }),
      (error) => {
        const output = error.stdout.toString() + error.stderr.toString()
        assert.equal(error.status, 1)
        assert.ok(output.includes('github-token'))
        assert.ok(output.includes('private-file'))
        assert.ok(!output.includes(token))
        assert.ok(!output.includes('synthetic local notes'))
        return true
      }
    )
    git('rm', '--cached', 'codex-global-instructions.txt')
    fs.writeFileSync(path.join(directory, 'notes.txt'), 'safe documentation')
    assert.equal(scanRepository(directory).findings.length, 0)
    const output = execFileSync(process.execPath, [script], { cwd: directory, encoding: 'utf8' })
    assert.match(output, /0 findings/)
  } finally {
    const target = fs.realpathSync(directory)
    assert.equal(path.dirname(target), fs.realpathSync(os.tmpdir()))
    assert.ok(path.basename(target).startsWith('fuyplex-privacy-'))
    fs.rmSync(target, { recursive: true, force: true })
  }
})
