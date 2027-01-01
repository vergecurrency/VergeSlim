import { createHash } from 'crypto'
import { execFileSync } from 'child_process'
import { bech32m } from 'bech32'
import { ml_dsa44 as mlDsa44 } from '@noble/post-quantum/ml-dsa'
import { PQ_CONTEXT, TESTNET_GENESIS } from '@/walletManager/electrumx/pq'
import { mergeTestnetWallets } from '@/walletManager/electrumx/mergeTestnet'
import WalletManager from '@/walletManager/WalletManager'
import ManagerConfig, { WalletConfigItem } from '@/walletManager/ManagerConfig'
import ElectrumXClient from '@/walletManager/electrumx/ElectrumXClient'
import ElectrumXWallet from '@/walletManager/ElectrumXWallet'
import constants from '@/utils/constants'
import { deriveElectrumAddressAt } from '@/walletManager/electrumx/derive'
import { getTestnetOutputScript } from '@/walletManager/electrumx/testnet'
import { getDefaultElectrumServers, getTestnetElectrumServer, serializeElectrumServer } from '@/utils/electrumServers'
// @ts-ignore
import Bitcore from 'bitcore-lib'

const mnemonic = 'abandon '.repeat(17) + 'agent'
const mainnetServer = getDefaultElectrumServers()[0]
const testnetServer = getTestnetElectrumServer()
const source: WalletConfigItem = {
  identifier: 'source', name: 'Source wallet', color: 'blue', backend: 'electrumx', coin: 'xvg', network: 'livenet',
  paperkey: mnemonic, passphrase: '', mnemonicPassphrase: 'fixture', singleAddress: false,
  electrumServer: serializeElectrumServer(mainnetServer)
}
const doubleSha256 = (payload: Buffer) =>
  createHash('sha256').update(createHash('sha256').update(payload).digest()).digest()

test('accepts native PQ testnet addresses and rejects wrong-network or invalid destinations', () => {
  const id = Buffer.alloc(32, 7)
  const words = bech32m.toWords(id)
  const address = bech32m.encode('vergeqxtest', words)
  expect(getTestnetOutputScript(address).toString('hex')).toBe(`5320${id.toString('hex')}b3`)
  expect(getTestnetOutputScript(bech32m.encode('xvgtpq', words))).toEqual(getTestnetOutputScript(address))
  const multisig = bech32m.encode('vergeqxtest', bech32m.toWords(Buffer.concat([Buffer.from([1]), id])))
  expect(getTestnetOutputScript(multisig).toString('hex')).toBe(`5420${id.toString('hex')}b3`)
  expect(() => getTestnetOutputScript(bech32m.encode('vergeqx', words))).toThrow('INVALID_ADDRESS')
  expect(() => getTestnetOutputScript(bech32m.encode('vergeqxtest', bech32m.toWords(Buffer.alloc(32))))).toThrow('INVALID_ADDRESS')
  expect(() => getTestnetOutputScript(`${address.slice(0, -1)}!`)).toThrow('INVALID_ADDRESS')
})

class TestManager extends WalletManager {
  public stored = new Map<string, WalletConfigItem>()
  protected startTicker (): void {}
  protected async persistWalletConfig (identifier: string, config: WalletConfigItem): Promise<void> {
    this.stored.set(identifier, config)
  }
}

afterEach(() => jest.restoreAllMocks())

const coreReceive = 'vergeqxtest19paj35pjs9xyzfx9h2r9e654vvhzxku4a36c3q5pleky53ralkgqdlah0g'
const coreChange = 'vergeqxtest10rmdlek5e64esd8n492xmcm5nkd092dnm5lsn8sx5wwrcukfffvsf3y9wr'
const coreLegacy = 'oczsQPm3QyJbuCMPx2nJXb4SQQEdR5gM6N'

test('one testnet wallet recovers both Core addresses and rotates PQ independently', async () => {
  jest.spyOn(ElectrumXWallet.prototype, 'syncPeriodically').mockResolvedValue(undefined)
  jest.spyOn(ElectrumXClient.prototype, 'subscribeAddress').mockResolvedValue(() => {})
  const manager = new TestManager()
  await manager.boot(new ManagerConfig([{ ...source, mnemonicPassphrase: '' }]))
  const wallet = await manager.createTestnetWallet(source.identifier)
  expect((await wallet.getAddress()).address).toBe(coreLegacy)
  expect((await wallet.getAddress(true)).address).toBe(coreReceive)
  expect(manager.stored.get(wallet.identifier)?.singleAddress).toBe(true)
  expect((await wallet.createAddress()).address).toBe(coreLegacy)
  expect((await wallet.createAddress(true)).address).toBe(coreReceive)
  wallet.setSingleAddress(false)
  const next = await wallet.createAddress(true)
  expect(next.path).toBe('pq:m/0/1')
  expect(next.address).not.toBe(coreReceive)
  expect((await wallet.getAddress()).address).toBe(coreLegacy)
  const reopened = new ElectrumXWallet(wallet.getWalletConfig(), testnetServer)
  expect((await reopened.getAddress(true)).address).toBe(next.address)
  expect(() => wallet.getAddressPrivateKey(next.path)).toThrow('WIF')
  await expect(manager.createTestnetWallet(source.identifier)).rejects.toThrow('already have')
  const main = new ElectrumXWallet(source, mainnetServer)
  await expect(main.getAddress(true)).rejects.toThrow('require testnet')
  const different = new ElectrumXWallet({ ...source, network: 'testnet' }, testnetServer)
  expect((await different.getAddress(true)).address).not.toBe(coreReceive)
  for (const w of [wallet, reopened, different, main]) w.close()
})

test('does not issue a PQ address beyond the seed recovery gap', async () => {
  const state = { discoveredExternalCount: 19, nextExternalIndex: 19, nextChangeIndex: 0, discoveredChangeCount: 0 }
  const wallet = new ElectrumXWallet({ ...source, network: 'testnet', pqState: state }, testnetServer)
  try {
    await expect(wallet.createAddress(true)).rejects.toThrow('seed can recover')
  } finally { wallet.close() }
  const used = new ElectrumXWallet({ ...source, network: 'testnet', pqState: { ...state, lastUsedExternalIndex: 0 } }, testnetServer)
  try {
    expect((await used.createAddress(true)).path).toBe('pq:m/0/20')
  } finally { used.close() }
})

test('migrates old PQ discovery state only into the same testnet seed and passphrase', async () => {
  const existing = { ...source, network: 'testnet' }
  const other = { ...existing, identifier: 'other', mnemonicPassphrase: '' }
  const state = { discoveredExternalCount: 5, discoveredChangeCount: 2, nextExternalIndex: 5, nextChangeIndex: 2 }
  const old = { ...existing, identifier: 'pq-only', pqTestnet: true, electrumState: state }
  const save = jest.fn().mockResolvedValue(undefined)
  const retire = jest.fn().mockResolvedValue(undefined)
  expect(await mergeTestnetWallets([other, existing, old], save, retire)).toEqual([other, { ...existing, pqState: state }])
  expect(retire).toHaveBeenCalledWith('pq-only')
  retire.mockClear()
  await expect(mergeTestnetWallets([existing, old], async () => { throw Error('locked') }, retire)).rejects.toThrow('locked')
  expect(retire).not.toHaveBeenCalled()
})

test('combines both formats, charges for each input and rejects a substituted signing path', async () => {
  const wallet = new ElectrumXWallet({ ...source, network: 'testnet', mnemonicPassphrase: '' }, testnetServer)
  jest.spyOn(ElectrumXClient.prototype, 'getHistory').mockResolvedValue([])
  jest.spyOn(ElectrumXClient.prototype, 'listUnspent').mockImplementation(async address =>
    [coreLegacy, coreReceive].includes(address) ? [{ txHash: (address === coreLegacy ? '11' : '22').repeat(32), vout: 0, value: 1000000, height: 42 }] : [])
  try {
    const proposal = await wallet.createTxProposal({ outputs: [{ toAddress: coreLegacy, amount: 1500000, message: '' }], feePerKb: 100000 })
    expect(proposal.inputPaths.sort()).toEqual(['m/0/0', 'pq:m/0/0'])
    const signed = await wallet.signTxProposal(proposal, '') as any
    expect(signed.rawTx.length / 2 * 100).toBeLessThanOrEqual(proposal.fee)
    const wrong = proposal.inputs.map(input => ({ ...input, path: 'm/0/0' }))
    await expect(wallet.signTxProposal({ ...proposal, inputs: wrong }, '')).rejects.toThrow('does not match')
  } finally { wallet.close() }
})

test.each([coreLegacy, coreReceive])('signs a PQ input for testnet recipient %s with PQ change', async recipient => {
  const wallet = new ElectrumXWallet({ ...source, network: 'testnet', mnemonicPassphrase: '' }, testnetServer)
  jest.spyOn(ElectrumXClient.prototype, 'getHistory').mockResolvedValue([])
  jest.spyOn(ElectrumXClient.prototype, 'listUnspent').mockImplementation(async address => address === coreReceive
    ? [{ txHash: '12'.repeat(32), vout: 0, value: 3000000, height: 80000 }] : [])
  try {
    const proposal = await wallet.createTxProposal({ outputs: [{ toAddress: recipient, amount: 1000000, message: '' }], feePerKb: 100000 })
    expect(proposal.changeAddress.address).toBe(coreChange)
    const signed = await wallet.signTxProposal(proposal, '') as any
    const raw = Buffer.from(signed.rawTx, 'hex')
    expect(proposal.fee).toBeGreaterThanOrEqual(raw.length * 100)
    const scriptLength = raw.readUInt16LE(50)
    expect(raw[49]).toBe(0xfd)
    const chunks: Buffer[] = []
    for (let pos = 52; pos < 52 + scriptLength;) {
      expect(raw[pos]).toBe(0x4d)
      const len = raw.readUInt16LE(pos + 1)
      chunks.push(raw.subarray(pos + 3, pos + 3 + len))
      pos += len + 3
    }
    expect(chunks.map(c => c.length)).toEqual([520, 520, 520, 520, 341, 520, 520, 272])
    const proof = Buffer.concat(chunks.slice(0, 5))
    const pub = Buffer.concat(chunks.slice(5))
    const script = getTestnetOutputScript(coreReceive)
    const replay = Buffer.from('0200000088130000', 'hex')
    const inner = doubleSha256(Buffer.concat([raw.subarray(0, 8), raw.subarray(12, 49), Buffer.from([35]), script,
      raw.subarray(52 + scriptLength), Buffer.from('41000000', 'hex')]))
    const digest = doubleSha256(Buffer.concat([Buffer.from([PQ_CONTEXT.length]), PQ_CONTEXT, replay,
      Buffer.from('c0c62d0000000000', 'hex'), doubleSha256(Buffer.concat([Buffer.from('VergePoS/TxSignature/v1'), replay, inner]))]))
    expect(proof[2420]).toBe(0x41)
    const verify = mlDsa44.verify as (...args: Uint8Array[]) => boolean
    expect(verify(...[pub, digest, proof.subarray(0, 2420), PQ_CONTEXT].map(buf => new Uint8Array(buf)))).toBe(true)
  } finally { wallet.close() }
})

// Opt-in, read-only check using Core's public mnemonic fixture, never a user wallet.
;(process.env.VERGE_LIVE_PQ === '1' ? test : test.skip)('queries both formats through Tor on live Verge testnet', async () => {
  const client = new ElectrumXClient(testnetServer, true, TESTNET_GENESIS, true)
  try {
    for (const address of [coreLegacy, coreReceive]) {
      expect(await client.getBalance(address)).toHaveProperty('confirmed')
      expect(await client.getHistory(address)).toBeInstanceOf(Array)
      expect(await client.listUnspent(address)).toBeInstanceOf(Array)
      const unsubscribe = await client.subscribeAddress(address, () => {})
      unsubscribe()
    }
  } finally { client.close() }
}, 90000)

test('creates a separate testnet wallet offline from the existing seed and passphrase', async () => {
  const sync = jest.spyOn(ElectrumXWallet.prototype, 'syncPeriodically').mockResolvedValue(undefined)
  const manager = new TestManager()
  await manager.boot(new ManagerConfig([source]))
  const wallet = await manager.createTestnetWallet(source.identifier)
  expect(sync).toHaveBeenCalledTimes(1)
  expect(sync.mock.instances[0]).toBe(wallet)
  const config = manager.stored.get(wallet.identifier)
  expect(config).toMatchObject({
    network: 'testnet', mnemonicPassphrase: 'fixture', paperkey: mnemonic,
    electrumServer: 'ssl://testnet.electrum-verge.cloud:51002'
  })
  expect(wallet.identifier).not.toBe(source.identifier)
  expect(manager.getWallet(source.identifier)?.info?.wallet.network).toBe('livenet')
  expect(manager.getTestnetWalletSources()).toHaveLength(0)
  await expect(manager.createTestnetWallet(source.identifier)).rejects.toThrow('already have a testnet wallet')
  await expect(manager.reconnectElectrumWallets(testnetServer)).rejects.toThrow('mainnet')

  const address = await wallet.getAddress()
  const key = wallet.getAddressPrivateKey(address.path)
  expect(key.toAddress().toString()).toBe(address.address)
  expect(Bitcore.encoding.Base58Check.decode(address.address)[0]).toBe(115)
  expect(Bitcore.encoding.Base58Check.decode(key.toWIF())[0]).toBe(243)
  expect(address.address).not.toBe(deriveElectrumAddressAt(mnemonic, 'fixture', 0, 0).address)
  expect(wallet.info?.wallet.supportsSending).toBe(true)
  wallet.close()
})

test('reopens an old testnet wallet using TLS without falling back to plaintext or mainnet', async () => {
  const wallet = new ElectrumXWallet({ ...source, network: 'testnet', electrumServer: 'tcp://testnet.electrum-verge.cloud:51001' }, mainnetServer)
  const servers: string[] = []
  const ping = jest.spyOn(ElectrumXClient.prototype, 'ping').mockImplementation(async function (this: ElectrumXClient) {
    servers.push(serializeElectrumServer(this.getServer()))
    throw new Error('offline')
  })
  try {
    const opening = wallet.open()
    expect(wallet.info?.wallet).toMatchObject({ electrumConnected: false, electrumSyncing: true })
    await expect(opening).rejects.toThrow('offline')
    expect(wallet.info?.wallet).toMatchObject({ electrumConnected: false, electrumSyncing: false })
    expect(servers).toEqual(['ssl://testnet.electrum-verge.cloud:51002'])
    expect(wallet.getWalletConfig().electrumServer).toBe(servers[0])
    await expect(wallet.setElectrumServer(mainnetServer)).rejects.toThrow('testnet')
    expect(() => new ElectrumXWallet({ ...source }, testnetServer)).toThrow('mainnet')
  } finally {
    wallet.close()
    ping.mockRestore()
  }
})

test.each(['legacy', 'pq'])('creates and signs a legacy testnet spend to a %s address with change', async format => {
  const wallet = new ElectrumXWallet({ ...source, network: 'testnet', singleAddress: true }, testnetServer, false)
  const receive = await wallet.getAddress()
  const recipient = format === 'pq' ? coreReceive : deriveElectrumAddressAt(mnemonic, 'other wallet', 0, 0, 'testnet').address
  const previousId = '0123456789abcdef'.repeat(4)
  const history = jest.spyOn(ElectrumXClient.prototype, 'getHistory').mockResolvedValue([])
  const unspent = jest.spyOn(ElectrumXClient.prototype, 'listUnspent').mockImplementation(async (address) =>
    address === receive.address ? [{ txHash: previousId, vout: 3, value: 3000000, height: 80000 }] : [])
  const broadcast = jest.spyOn(ElectrumXClient.prototype, 'broadcastTransaction')
    .mockImplementation(async raw => doubleSha256(Buffer.from(raw, 'hex')).reverse().toString('hex'))
  const clock = jest.spyOn(Date, 'now').mockReturnValue(1790000000000)
  try {
    await expect(wallet.createTxProposal({
      outputs: [{ toAddress: deriveElectrumAddressAt(mnemonic, '', 0, 0).address, amount: 1000000, message: '' }]
    })).rejects.toThrow('INVALID_ADDRESS')
    expect(unspent).not.toHaveBeenCalled()
    const proposal = await wallet.createTxProposal({
      outputs: [{ toAddress: recipient, amount: 1000000, message: '' }],
      feePerKb: 100000
    })
    const signed = await wallet.signTxProposal(proposal, '') as any
    const raw = Buffer.from(signed.rawTx, 'hex')
    expect(raw.subarray(0, 4).toString('hex')).toBe('58564705')
    expect(raw.subarray(8, 12).toString('hex')).toBe('00585647')
    expect(raw[12]).toBe(1)
    expect(raw.subarray(13, 45)).toEqual(Buffer.from(previousId, 'hex').reverse())
    expect(raw.readUInt32LE(45)).toBe(3)
    const sigScript = raw.subarray(50, 50 + raw[49])
    const signature = sigScript.subarray(1, sigScript[0] + 1)
    expect(signature[signature.length - 1]).toBe(0x41)
    const previousScript = getTestnetOutputScript(receive.address)
    const sequenceAndOutputs = raw.subarray(50 + raw[49])
    const preimage = Buffer.concat([
      raw.subarray(0, 8), raw.subarray(12, 49), Buffer.from([previousScript.length]), previousScript,
      sequenceAndOutputs, Buffer.from('41000000', 'hex')
    ])
    const digest = doubleSha256(Buffer.concat([
      Buffer.from('VergePoS/TxSignature/v1'), Buffer.from('0200000088130000', 'hex'), doubleSha256(preimage)
    ]))
    const key = wallet.getAddressPrivateKey(receive.path)
    const verifies = (signatureBytes: Buffer) => signatureBytes[signatureBytes.length - 1] === 0x41 &&
      Bitcore.crypto.ECDSA.verify(digest, Bitcore.crypto.Signature.fromDER(signatureBytes.subarray(0, -1)), key.publicKey)
    expect(verifies(signature)).toBe(true)

    // Optionally cross-check against the installed Verge Core CLI, with fixture keys only.
    const vergeTx = process.env.VERGE_CORE_TX
    if (vergeTx) {
      const prevouts = [{
        txid: previousId, vout: 3, scriptPubKey: previousScript.toString('hex'), amount: 3000000 / constants.satoshiDivider
      }]
      const decoded = JSON.parse(execFileSync(vergeTx, [
        '-testnet', '-json', signed.rawTxUnsigned, `set=prevtxs:${JSON.stringify(prevouts)}`,
        `set=privatekeys:${JSON.stringify([key.toWIF()])}`, 'sign=ALL'
      ], { encoding: 'utf8' }))
      const coreScript = Buffer.from(decoded.vin[0].scriptSig.hex, 'hex')
      expect(verifies(coreScript.subarray(1, coreScript[0] + 1))).toBe(true)
      expect(execFileSync(vergeTx, ['-testnet', '-txid', signed.rawTx], { encoding: 'utf8' }).trim()).toBe(signed.txid)
    }
    expect(sequenceAndOutputs[4]).toBe(2)
    expect(sequenceAndOutputs.readUInt32LE(5)).toBe(1000000)
    const script = getTestnetOutputScript(recipient)
    expect(sequenceAndOutputs.subarray(14, 14 + script.length)).toEqual(script)
    expect(sequenceAndOutputs.readUInt32LE(14 + script.length)).toBe(3000000 - 1000000 - proposal.fee)

    await expect(wallet.broadcastTxProposal({ ...signed, network: 'livenet' })).rejects.toThrow('another wallet or network')
    expect(broadcast).not.toHaveBeenCalled()
    await expect(wallet.broadcastTxProposal(signed)).resolves.toMatchObject({ status: 'broadcasted', txid: signed.txid })
    expect(broadcast).toHaveBeenCalledWith(signed.rawTx)
  } finally {
    wallet.close()
    history.mockRestore()
    unspent.mockRestore()
    broadcast.mockRestore()
    clock.mockRestore()
  }
})
