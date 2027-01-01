import { TxProposalResponse } from '@/walletManager/models/TxProposal'
import { VERGE_TESTNET } from '@/walletManager/electrumx/derive'
import { bech32m } from 'bech32'
import { PQ_CONTEXT } from './pq'
// @ts-ignore
import Bitcore from 'bitcore-lib'
export { TESTNET_GENESIS } from './pq'

const POS_VERSION = 0x05475658
const POS_REPLAY_MARKER = 0x47565800
const SIGHASH_ALL_POS = 0x41
const TESTNET_NETWORK_ID = 2
const TESTNET_POS_ACTIVATION_HEIGHT = 5000
const SIGNATURE_DOMAIN = Buffer.from('VergePoS/TxSignature/v1', 'ascii')

export const getTestnetOutputScript = (address: string): Buffer => {
  const decoded = bech32m.decodeUnsafe(address)
  if (decoded && (decoded.prefix === 'vergeqxtest' || decoded.prefix === 'xvgtpq')) {
    const words = bech32m.fromWordsUnsafe(decoded.words)
    const payload = Buffer.from(words || [])
    const multisig = payload.length === 33 && payload[0] === 1
    const id = multisig ? payload.subarray(1) : payload
    if (id.length === 32 && id.some(byte => byte !== 0)) {
      // Core encodes PQ destinations as OP_3 (key) or OP_4 (multisig), ID, OP_NOP4.
      return Buffer.concat([Buffer.from([multisig ? 0x54 : 0x53, 0x20]), id, Buffer.from([0xb3])])
    }
  }
  try {
    return Bitcore.Script.fromAddress(new Bitcore.Address(address, VERGE_TESTNET)).toBuffer()
  } catch {
    throw new Error('INVALID_ADDRESS: Enter a Verge testnet address')
  }
}

export const signTestnetTransaction = (
  proposal: TxProposalResponse & { timestamp?: number },
  getPrivateKey: (path: string) => any,
  getChangeAddress: (path: string) => string,
  signPq: (path: string, digest: Buffer) => Buffer
) => {
  const amount = proposal.amount
  const timestamp = proposal.timestamp ?? proposal.createdOn
  const total = proposal.inputs.reduce((sum, input) => sum + input.satoshis, 0)
  const change = total - amount - proposal.fee
  if (proposal.network !== 'testnet' || proposal.outputs.length !== 1 || !proposal.inputs.length ||
      !Number.isSafeInteger(total) || !Number.isSafeInteger(amount) || amount <= 0 ||
      !Number.isSafeInteger(proposal.fee) || proposal.fee <= 0 || change < 0 ||
      timestamp === undefined || !Number.isInteger(timestamp) || timestamp <= 0 || timestamp > 0xffffffff) {
    throw new Error('Invalid Verge testnet transaction proposal')
  }

  const outputs = [{ amount, script: getTestnetOutputScript(proposal.outputs[0].toAddress) }]
  if (change > 0) {
    const { path, address } = proposal.changeAddress
    if (address !== getChangeAddress(path)) {
      throw new Error('Invalid Verge testnet change address')
    }
    outputs.push({ amount: change, script: getTestnetOutputScript(address) })
  }

  const empty = Buffer.alloc(0)
  const outpoints = new Set<string>()
  const inputs = proposal.inputs.map(input => {
    const outpoint = `${input.txid.toLowerCase()}:${input.vout}`
    if (outpoints.has(outpoint) || !/^[a-f0-9]{64}$/i.test(input.txid) ||
        !Number.isInteger(input.vout) || input.vout < 0 || input.vout >= 0xffffffff ||
        !Number.isSafeInteger(input.satoshis) || input.satoshis <= 0) {
      throw new Error('Invalid Verge testnet transaction input')
    }
    outpoints.add(outpoint)
    const ownedAddress = getChangeAddress(input.path)
    if (ownedAddress !== input.address) throw new Error('Verge testnet input does not match the wallet key')
    const key = input.path.startsWith('pq:') ? null : getPrivateKey(input.path)
    const script = getTestnetOutputScript(ownedAddress)
    if (script.toString('hex') !== input.scriptPubKey.toLowerCase()) {
      throw new Error('Verge testnet input does not match the wallet key')
    }
    return { txid: Buffer.from(input.txid, 'hex').reverse(), vout: input.vout, key, script }
  })

  // Core includes the marker on the wire, but not in the P2PKH signature preimage.
  const serialize = (scriptAt: (index: number) => Buffer, forSignature = false): Buffer => {
    const writer = new Bitcore.encoding.BufferWriter()
    writer.writeInt32LE(POS_VERSION).writeUInt32LE(timestamp)
    if (!forSignature) writer.writeUInt32LE(POS_REPLAY_MARKER)
    writer.writeVarintNum(inputs.length)
    inputs.forEach((input, index) => {
      const script = scriptAt(index)
      writer.write(input.txid).writeUInt32LE(input.vout).writeVarintNum(script.length)
        .write(script).writeUInt32LE(0xffffffff)
    })
    writer.writeVarintNum(outputs.length)
    outputs.forEach(output => {
      writer.writeUInt64LEBN(Bitcore.crypto.BN.fromNumber(output.amount))
        .writeVarintNum(output.script.length).write(output.script)
    })
    writer.writeUInt32LE(0)
    if (forSignature) writer.writeUInt32LE(SIGHASH_ALL_POS)
    return writer.toBuffer()
  }

  const hash = Bitcore.crypto.Hash.sha256sha256
  const scripts = inputs.map((input, index) => {
    const inner = hash(serialize(i => i === index ? input.script : empty, true))
    const tagged = new Bitcore.encoding.BufferWriter()
      .write(SIGNATURE_DOMAIN).writeUInt32LE(TESTNET_NETWORK_ID)
      .writeInt32LE(TESTNET_POS_ACTIVATION_HEIGHT).write(inner).toBuffer()
    if (!input.key) {
      const preimage = new Bitcore.encoding.BufferWriter().writeVarintNum(PQ_CONTEXT.length).write(PQ_CONTEXT)
        .writeUInt32LE(TESTNET_NETWORK_ID).writeInt32LE(TESTNET_POS_ACTIVATION_HEIGHT)
        .writeUInt64LEBN(Bitcore.crypto.BN.fromNumber(proposal.inputs[index].satoshis)).write(hash(tagged)).toBuffer()
      return signPq(proposal.inputs[index].path, hash(preimage))
    }
    const signature = Bitcore.crypto.ECDSA.sign(hash(tagged), input.key)
    return Bitcore.Script.buildPublicKeyHashIn(input.key.publicKey, signature, SIGHASH_ALL_POS).toBuffer()
  })
  const rawTx = serialize(index => scripts[index])
  return {
    rawTxUnsigned: serialize(() => empty).toString('hex'),
    rawTx: rawTx.toString('hex'),
    txid: Buffer.from(hash(rawTx)).reverse().toString('hex')
  }
}
