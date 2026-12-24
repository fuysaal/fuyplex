import { utils } from 'ssh2'

type Options = Parameters<typeof utils.generateKeyPairSync>[1]

/** An ed25519 pair for tests. ssh2 now and then makes one it cannot read back; those are skipped. */
export function ed25519Pair(opts?: Options): { private: string; public: string } {
  for (let i = 0; i < 10; i++) {
    const k = opts
      ? utils.generateKeyPairSync('ed25519', opts)
      : utils.generateKeyPairSync('ed25519')
    if (!(utils.parseKey(k.public) instanceof Error)) return k
  }
  throw new Error('no readable ed25519 key in 10 tries')
}
