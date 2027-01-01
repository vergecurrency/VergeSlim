import { createHash, createHmac, pbkdf2Sync, randomBytes } from 'crypto'
import { bech32m } from 'bech32'
import { ml_dsa44 as mlDsa44 } from '@noble/post-quantum/ml-dsa'

export const TESTNET_GENESIS = '000005e0bb94e3a30a565d1a14ad95a189d47ca45c5bbbe48ee7a32eab8cb980'
export const PQ_CONTEXT = Buffer.from('Verge/Transaction/MLDSA44/v1')
const keyDomain = Buffer.from('Verge/PQKey/MLDSA44/v1')
const hmac = (key: string | Buffer, data: Buffer) => createHmac('sha512', key).update(data).digest()
const indexBytes = (n: number) => {
  const bytes = Buffer.alloc(4)
  bytes.writeUInt32BE(n)
  return bytes
}
const sha = (data: Buffer) => createHash('sha256').update(data).digest()

// Account 0 of Core's verge-pq-hd-v1 testnet profile, independent of BIP32.
export function pqAccount (words: string, passphrase: string): Buffer {
  const seed = pbkdf2Sync(words.trim().split(/\s+/).join(' ').normalize('NFKD'),
    'mnemonic' + passphrase.normalize('NFKD'), 2048, 64, 'sha512')
  const master = hmac('Verge/PQWallet/Recovery/v1', seed)
  seed.fill(0)
  try {
    return hmac(master, Buffer.concat([Buffer.from('Verge/PQWallet/Account/v1'), indexBytes(2),
      Buffer.from(TESTNET_GENESIS, 'hex'), indexBytes(0), Buffer.from([1])]))
  } finally { master.fill(0) }
}

export function withPqKey<T> (account: Buffer, path: string, use: (key: ReturnType<typeof mlDsa44.keygen>, address: string) => T): T {
  const parts = /^m\/([01])\/(0|[1-9]\d*)$/.exec(path)
  if (!parts || Number(parts[2]) > 0x7fffffff) throw new Error('Invalid testnet PQ key path')
  const prk = hmac('Verge/PQWallet/MLDSA44/v1', account)
  const block = hmac(prk, Buffer.concat([Buffer.from('key'), indexBytes(+parts[1]), indexBytes(+parts[2]), Buffer.from([1])]))
  prk.fill(0)
  const seed = new Uint8Array(block.subarray(0, 32))
  try {
    const key = mlDsa44.keygen(seed)
    try {
      const id = sha(sha(Buffer.concat([Buffer.from([keyDomain.length]), keyDomain,
        Buffer.from([0xfd, 0x20, 0x05]), key.publicKey])))
      return use(key, bech32m.encode('vergeqxtest', bech32m.toWords(id)))
    } finally { key.secretKey.fill(0) }
  } finally { seed.fill(0); block.fill(0) }
}

export function pqProof (key: ReturnType<typeof mlDsa44.keygen>, digest: Buffer): Buffer {
  // v0.4.1 supports the fourth (randomness) argument at runtime.
  const sign = mlDsa44.sign as (sk: Uint8Array, msg: Uint8Array, ctx: Uint8Array, rand: Uint8Array) => Uint8Array
  const signature = sign(key.secretKey, new Uint8Array(digest), new Uint8Array(PQ_CONTEXT), new Uint8Array(randomBytes(32)))
  const chunks: Buffer[] = []
  for (const data of [Buffer.concat([signature, Buffer.from([0x41])]), Buffer.from(key.publicKey)]) {
    for (let offset = 0; offset < data.length; offset += 520) {
      const chunk = data.subarray(offset, offset + 520)
      chunks.push(Buffer.from([0x4d, chunk.length & 255, chunk.length >>> 8]), chunk)
    }
  }
  return Buffer.concat(chunks)
}
