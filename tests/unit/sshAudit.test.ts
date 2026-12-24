import {
  auditBanner,
  auditNegotiation,
  auditWarning,
  offerCollector,
  type Negotiated
} from '../../src/shared/sshAudit'

const neg = (
  o: Partial<Negotiated> & Partial<Record<'cipher' | 'mac', string>> = {}
): Negotiated => ({
  kex: o.kex ?? 'curve25519-sha256',
  hostKey: o.hostKey ?? 'ssh-ed25519',
  cs: o.cs ?? { cipher: o.cipher ?? 'aes256-gcm@openssh.com', mac: o.mac ?? 'hmac-sha2-256' },
  sc: o.sc ?? { cipher: o.cipher ?? 'aes256-gcm@openssh.com', mac: o.mac ?? 'hmac-sha2-256' }
})

test('a modern server grades ok', () => {
  const a = auditNegotiation(neg())
  expect(a.grade).toBe('ok')
  expect(a.terrapin).toBe(false)
  expect(auditBanner(a)).toContain('strong')
})

test('weak algorithms are flagged', () => {
  const a = auditNegotiation(
    neg({
      hostKey: 'ssh-dss',
      kex: 'diffie-hellman-group1-sha1',
      cipher: '3des-cbc',
      mac: 'hmac-md5'
    })
  )
  expect(a.grade).toBe('weak')
  expect(a.items.filter((i) => i.severity === 'weak').length).toBeGreaterThanOrEqual(4)
  expect(auditBanner(a)).toContain('weak')
})

test('ssh-rsa and CBC are dated, not weak', () => {
  const a = auditNegotiation(neg({ hostKey: 'ssh-rsa', cipher: 'aes256-cbc', mac: 'hmac-sha1' }))
  expect(a.grade).toBe('dated')
})

test('Terrapin: chacha20-poly1305 and CBC+ETM are flagged', () => {
  expect(auditNegotiation(neg({ cipher: 'chacha20-poly1305@openssh.com' })).terrapin).toBe(true)
  expect(
    auditNegotiation(
      neg({
        cs: { cipher: 'aes256-cbc', mac: 'hmac-sha2-256-etm@openssh.com' },
        sc: { cipher: 'aes256-gcm@openssh.com', mac: 'hmac-sha2-256' }
      })
    ).terrapin
  ).toBe(true)
  expect(auditNegotiation(neg()).terrapin).toBe(false)
})

test('Terrapin is not reported when the server offers strict-kex', () => {
  const n = neg({ cipher: 'chacha20-poly1305@openssh.com', mac: '' })
  const offer = {
    kex: ['curve25519-sha256'],
    hostKey: ['ssh-ed25519'],
    cipher: ['chacha20-poly1305@openssh.com'],
    mac: ['hmac-sha2-256-etm@openssh.com'],
    strictKex: true
  }
  const a = auditNegotiation(n, offer)
  expect(a.terrapin).toBe(false)
  expect(a.grade).toBe('ok')
  expect(a.tips).toEqual([])
})

test('AEAD ciphers show an implicit MAC instead of an empty line', () => {
  const a = auditNegotiation(neg({ mac: '' }))
  expect(a.items.find((i) => i.what === 'MAC')?.detail).toContain('implicit')
})

test('hmac-sha1-etm is dated', () => {
  expect(
    auditNegotiation(neg({ cipher: 'aes256-ctr', mac: 'hmac-sha1-etm@openssh.com' })).grade
  ).toBe('dated')
})

test('hardening tips: root, password login, weak offered algorithms, no strict-kex', () => {
  const offer = {
    kex: ['curve25519-sha256', 'diffie-hellman-group14-sha1'],
    hostKey: ['ssh-ed25519', 'ssh-rsa'],
    cipher: ['aes256-gcm@openssh.com', 'aes128-cbc'],
    mac: ['hmac-sha2-256', 'hmac-sha1'],
    strictKex: false
  }
  const a = auditNegotiation(neg(), offer, {
    username: 'root',
    methods: ['publickey', 'password'],
    usedMethod: 'password'
  })
  expect(a.grade).toBe('ok')
  const text = a.tips.map((t) => t.text).join('\n')
  expect(text).toContain('PermitRootLogin no')
  expect(text).toContain('PasswordAuthentication no')
  expect(text).toContain('diffie-hellman-group14-sha1')
  expect(text).toContain('ssh-rsa')
  expect(text).toContain('aes128-cbc')
  expect(text).toContain('hmac-sha1')
  expect(text).toContain('strict-kex')
  const banner = auditBanner(a)
  expect(banner).toContain('Hardening tips (7)')
  expect(banner).toContain('https://man.openbsd.org/sshd_config')
  expect(banner).toContain('strong = ')
})

test('offerCollector reads the remote lists from ssh2 debug lines, first handshake only', () => {
  const c = offerCollector()
  c.feed('Handshake: (local) KEX method: curve25519-sha256')
  c.feed(
    'Handshake: (remote) KEX method: curve25519-sha256,ext-info-s,kex-strict-s-v00@openssh.com'
  )
  c.feed('Handshake: (remote) Host key format: ssh-ed25519,rsa-sha2-512')
  c.feed('Handshake: (remote) C->S cipher: chacha20-poly1305@openssh.com,aes256-gcm@openssh.com')
  c.feed('Handshake: (remote) S->C cipher: chacha20-poly1305@openssh.com,aes256-gcm@openssh.com')
  c.feed('Handshake: (remote) C->S MAC: hmac-sha2-256-etm@openssh.com')
  c.feed('Handshake: (remote) S->C MAC: hmac-sha2-256-etm@openssh.com')
  c.feed('Handshake completed')
  c.feed('Handshake: (remote) KEX method: diffie-hellman-group1-sha1')
  expect(c.offer()).toEqual({
    kex: ['curve25519-sha256'],
    hostKey: ['ssh-ed25519', 'rsa-sha2-512'],
    cipher: ['chacha20-poly1305@openssh.com', 'aes256-gcm@openssh.com'],
    mac: ['hmac-sha2-256-etm@openssh.com'],
    strictKex: true
  })
})

test('a clean start warns about weak servers only, with the weak parts', () => {
  expect(auditWarning(auditNegotiation(neg()))).toBe('')
  const weak = auditNegotiation(neg({ cipher: '3des-cbc' }))
  expect(weak.grade).toBe('weak')
  const line = auditWarning(weak)
  expect(line).toContain('SSH security: weak')
  expect(line).toContain('3des-cbc')
  expect(line).not.toContain('curve25519')
  expect(line.match(/\n/g)).toHaveLength(1)
})
