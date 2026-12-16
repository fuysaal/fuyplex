import { redact } from '../../src/shared/redact'
import { inScope, isScopeEntry } from '../../src/shared/scope'

test('secrets are masked, ordinary text stays', () => {
  const src = [
    'export AWS_ACCESS_KEY_ID=AKIAIOSFODNN7EXAMPLE',
    'password=hunter2 user=bob',
    'mysql -u root --password="s3 cret"',
    'curl -H "Authorization: Bearer abcdefghijklmnop1234567890"',
    'git clone https://bob:ghp_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa@github.com/x/y',
    'Administrator:500:aad3b435b51404eeaad3b435b51404ee:31d6cfe0d16ae931b73c59d7e0c089c0:::',
    '-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAA\n-----END OPENSSH PRIVATE KEY-----',
    'ls -la /var/log'
  ].join('\n')
  const r = redact(src)
  for (const s of [
    'AKIAIOSFODNN7EXAMPLE',
    'hunter2',
    's3 cret',
    'abcdefghijklmnop1234567890',
    'ghp_aaaa',
    '31d6cfe0',
    'b3BlbnNzaC1rZXktdjEAAAAA'
  ])
    expect(r.text).not.toContain(s)
  expect(r.text).toContain('password=[REDACTED password] user=bob')
  expect(r.text).toContain('Bearer [REDACTED bearer token]')
  expect(r.text).toContain('ls -la /var/log')
  expect(r.count).toBeGreaterThanOrEqual(7)
})

test('scope: names, wildcards, CIDR and ranges', () => {
  const scope = ['app.example.com', '*.corp.local', '10.0.0.0/24', '192.168.1.10-192.168.1.20']
  expect(inScope('APP.example.com', scope)).toBe(true)
  expect(inScope('db.corp.local', scope)).toBe(true)
  expect(inScope('corp.local', scope)).toBe(false)
  expect(inScope('10.0.0.200', scope)).toBe(true)
  expect(inScope('10.0.1.1', scope)).toBe(false)
  expect(inScope('192.168.1.15', scope)).toBe(true)
  expect(inScope('192.168.1.21', scope)).toBe(false)
  expect(inScope('evil.com', scope)).toBe(false)
  expect(inScope('anything', [])).toBe(true)
  expect(isScopeEntry('10.0.0.0/33')).toBe(false)
  expect(isScopeEntry('a b')).toBe(false)
  expect(isScopeEntry('*.example.com')).toBe(true)
})
