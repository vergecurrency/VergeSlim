import { createHash } from 'crypto'
import { execFileSync } from 'child_process'
import { bech32m } from 'bech32'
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
    electrumServer: 'tcp://testnet.electrum-verge.cloud:51001'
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

test('fails testnet requests without trying any mainnet server', async () => {
  const wallet = new ElectrumXWallet({ ...source, network: 'testnet' }, mainnetServer)
  const servers: string[] = []
  const ping = jest.spyOn(ElectrumXClient.prototype, 'ping').mockImplementation(async function (this: ElectrumXClient) {
    servers.push(this.getServer().host)
    throw new Error('offline')
  })
  try {
    const opening = wallet.open()
    expect(wallet.info?.wallet).toMatchObject({ electrumConnected: false, electrumSyncing: true })
    await expect(opening).rejects.toThrow('offline')
    expect(wallet.info?.wallet).toMatchObject({ electrumConnected: false, electrumSyncing: false })
    expect(servers).toEqual([testnetServer.host])
    await expect(wallet.setElectrumServer(mainnetServer)).rejects.toThrow('testnet')
    expect(() => new ElectrumXWallet({ ...source }, testnetServer)).toThrow('mainnet')
  } finally {
    wallet.close()
    ping.mockRestore()
  }
})

test('creates, signs and broadcasts a replay-protected testnet spend with change', async () => {
  const wallet = new ElectrumXWallet({ ...source, network: 'testnet', singleAddress: true }, testnetServer, false)
  const receive = await wallet.getAddress()
  const recipient = deriveElectrumAddressAt(mnemonic, 'other wallet', 0, 0, 'testnet').address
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
    expect(sequenceAndOutputs.subarray(14, 39)).toEqual(getTestnetOutputScript(recipient))
    expect(sequenceAndOutputs.readUInt32LE(39)).toBe(3000000 - 1000000 - proposal.fee)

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
