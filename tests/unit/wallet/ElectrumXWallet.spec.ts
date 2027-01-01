import ElectrumXWallet from '@/walletManager/ElectrumXWallet'
import AddressInfo from '@/walletManager/models/AddressInfo'
import ElectrumXClient, { ElectrumTransaction } from '@/walletManager/electrumx/ElectrumXClient'
import { getDefaultElectrumServers, normalizeElectrumServer, serializeElectrumServer } from '@/utils/electrumServers'

const receiveAddress = 'test-receive-address'
const changeAddress = 'test-change-address'
const transactionHash = 'test-transaction'

class TestWallet extends ElectrumXWallet {
  public history = [{ txHash: transactionHash, height: 0 }]
  public getTransaction = jest.fn(async (): Promise<ElectrumTransaction> => ({
    txid: transactionHash,
    vin: [],
    vout: [{ n: 0, value: 1, scriptPubKey: { address: receiveAddress } }]
  }))
  public getBalance = jest.fn(async (_address: string) => ({ confirmed: 0, unconfirmed: 0 }))
  public getHistory = jest.fn(async (address: string) => address === receiveAddress ? this.history : [])
  public ping = jest.fn(async () => 'ok')
  public connected = true

  constructor (server = normalizeElectrumServer({ host: 'history.test', port: 50002 }), useTor = true) {
    super({
      identifier: 'test-wallet',
      name: 'Test wallet',
      coin: 'xvg',
      network: 'livenet',
      color: '',
      paperkey: '',
      passphrase: '',
      singleAddress: true,
      electrumServer: serializeElectrumServer(server)
    }, server, useTor)

    jest.spyOn(this.client, 'getHistory').mockImplementation(this.getHistory)
    jest.spyOn(this.client, 'getBalance').mockImplementation(this.getBalance)
    jest.spyOn(this.client, 'getTransaction').mockImplementation(this.getTransaction)
    jest.spyOn(this.client, 'ping').mockImplementation(this.ping)
    jest.spyOn(this.client, 'isConnected').mockImplementation(() => this.connected)
    this.setElectrumConnectionState(true)
  }

  protected async ensureAddressSpace (): Promise<AddressInfo[]> {
    return [
      { address: receiveAddress, path: 'm/0/0' } as AddressInfo,
      { address: changeAddress, path: 'm/1/0' } as AddressInfo
    ]
  }

  protected scheduleAddressSubscriptions (): void {}

  public async finishHistory (): Promise<void> {
    await this.txClassificationPromise
  }

  public readTransaction (txid: string): Promise<ElectrumTransaction> {
    return this.getTransactionDetails(txid)
  }

  public async updateSubscribedAddress (address: string): Promise<void> {
    this.changedAddresses.add(address)
    await this.refreshChangedAddresses()
  }
}

test('keeps classified history on refresh and reloads a transaction when its block height changes', async () => {
  const wallet = new TestWallet()
  try {
    await wallet.fetchTxHistory()
    await wallet.finishHistory()
    expect(wallet.getTxHistory()[0].action).toBe('receiving')

    const classified = wallet.getTxHistory()[0]
    await wallet.fetchTxHistory()
    expect(wallet.getTransaction).toHaveBeenCalledTimes(1)
    expect(wallet.getTxHistory()[0]).toBe(classified)
    expect(wallet.info?.wallet.electrumSyncingHistory).toBe(false)

    wallet.history = [{ txHash: transactionHash, height: 100 }]
    await wallet.fetchTxHistory()
    await wallet.finishHistory()
    expect(wallet.getTransaction).toHaveBeenCalledTimes(2)
    expect(wallet.getTxHistory()[0]).toMatchObject({ action: 'received', blockheight: 100 })
  } finally {
    wallet.close()
  }
})

test('idle ticks skip address requests and still refresh after a disconnect', async () => {
  const wallet = new TestWallet()
  const clock = jest.spyOn(Date, 'now').mockReturnValue(1000)
  try {
    await wallet.open()
    await wallet.syncPeriodically()
    await wallet.finishHistory()

    clock.mockReturnValue(31000)
    await wallet.syncPeriodically()
    expect(wallet.getBalance).toHaveBeenCalledTimes(2)
    expect(wallet.getHistory).toHaveBeenCalledTimes(2)
    expect(wallet.ping).toHaveBeenCalledTimes(1)

    clock.mockReturnValue(181000)
    await wallet.syncPeriodically()
    expect(wallet.ping).toHaveBeenCalledTimes(2)
    expect(wallet.getHistory).toHaveBeenCalledTimes(2)

    wallet.connected = false
    await wallet.syncPeriodically()
    expect(wallet.getBalance).toHaveBeenCalledTimes(4)
    expect(wallet.getHistory).toHaveBeenCalledTimes(4)
  } finally {
    clock.mockRestore()
    wallet.close()
  }
})

test('a subscription update refreshes only the affected address', async () => {
  const wallet = new TestWallet()
  try {
    await wallet.syncPeriodically()
    await wallet.finishHistory()
    wallet.getBalance.mockClear()
    wallet.getHistory.mockClear()

    wallet.history = [{ txHash: transactionHash, height: 100 }]
    await wallet.updateSubscribedAddress(receiveAddress)
    await wallet.finishHistory()

    expect(wallet.getBalance.mock.calls).toEqual([[receiveAddress]])
    expect(wallet.getHistory.mock.calls).toEqual([[receiveAddress]])
    expect(wallet.getTxHistory()[0].blockheight).toBe(100)
  } finally {
    wallet.close()
  }
})

test('uses the other bundled server when the preferred server rejects its handshake', async () => {
  const [preferred, alternate] = getDefaultElectrumServers()
  const wallet = new TestWallet(preferred)
  const fallbackPing = jest.spyOn(ElectrumXClient.prototype, 'ping').mockResolvedValue('ok')
  const fallbackBalance = jest.spyOn(ElectrumXClient.prototype, 'getBalance').mockResolvedValue({ confirmed: 7, unconfirmed: 0 })

  try {
    wallet.ping.mockRejectedValueOnce(new Error('excessive resource usage'))
    await wallet.open()

    expect(fallbackPing).toHaveBeenCalledTimes(1)
    expect(fallbackBalance).toHaveBeenCalledTimes(2)
    expect(wallet.info?.wallet.electrumServer).toContain(alternate.host)
    expect(wallet.info?.balance.totalAmount).toBe(14)
    expect(wallet.getWalletConfig().electrumServer).toBe(serializeElectrumServer(preferred))
  } finally {
    wallet.close()
    fallbackPing.mockRestore()
    fallbackBalance.mockRestore()
  }
})

test('skips the onion fallback when Tor is disabled', async () => {
  const [preferred, alternate] = getDefaultElectrumServers()
  const wallet = new TestWallet(preferred, false)
  const fallbackPing = jest.spyOn(ElectrumXClient.prototype, 'ping').mockRejectedValue(new Error('timed out'))

  try {
    wallet.ping.mockRejectedValueOnce(new Error('excessive resource usage'))
    await expect(wallet.open()).rejects.toThrow(alternate.host)
    expect(wallet.ping).toHaveBeenCalledTimes(1)
    expect(fallbackPing).toHaveBeenCalledTimes(1)
    expect(wallet.info?.wallet.electrumConnected).toBe(false)
  } finally {
    wallet.close()
    fallbackPing.mockRestore()
  }
})

test('uses the onion service on TCP port 50001 when both SSL servers fail', async () => {
  const [preferred, alternate, onion] = getDefaultElectrumServers()
  const wallet = new TestWallet(preferred)
  const attempted = [] as string[]
  const fallbackPing = jest.spyOn(ElectrumXClient.prototype, 'ping').mockImplementation(async function (this: ElectrumXClient) {
    const server = this.getServer()
    attempted.push(serializeElectrumServer(server))
    if (server.host === alternate.host) {
      throw new Error('timed out')
    }
    return 'ok'
  })
  const fallbackBalance = jest.spyOn(ElectrumXClient.prototype, 'getBalance').mockResolvedValue({ confirmed: 7, unconfirmed: 0 })

  try {
    wallet.ping.mockRejectedValueOnce(new Error('excessive resource usage'))
    await wallet.open()
    expect(attempted).toEqual([serializeElectrumServer(alternate), `tcp://${onion.host}:50001`])
    expect(wallet.info?.wallet.electrumServer).toBe(`${onion.host}:50001 (TCP)`)
    expect(wallet.info?.balance.totalAmount).toBe(14)
  } finally {
    wallet.close()
    fallbackPing.mockRestore()
    fallbackBalance.mockRestore()
  }
})

test('counts address histories and unique transaction requests before classification', async () => {
  const wallet = new TestWallet()
  let releaseAddress!: () => void
  const pendingAddress = new Promise<void>(resolve => { releaseAddress = resolve })
  let releaseTransaction!: () => void
  const pendingTransaction = new Promise<void>(resolve => { releaseTransaction = resolve })
  wallet.getHistory.mockImplementation(async address => {
    if (address === changeAddress) await pendingAddress
    return wallet.history
  })
  wallet.getTransaction.mockImplementation(async () => {
    await pendingTransaction
    return { txid: transactionHash, vin: [], vout: [] }
  })
  const history = wallet.fetchTxHistory()
  try {
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(wallet.info?.wallet.electrumHistoryProgress).toEqual({ stage: 'addresses', completed: 1, total: 2 })
    releaseAddress()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(wallet.info?.wallet.electrumHistoryProgress).toEqual({ stage: 'transactions', completed: 0, total: 1 })
    expect(wallet.getHistory).toHaveBeenCalledTimes(2)
    expect(wallet.getTransaction).toHaveBeenCalledTimes(1)
  } finally {
    releaseAddress()
    releaseTransaction()
    await history
    await wallet.finishHistory()
    wallet.close()
  }
})

test('reports detail progress after rows are visible and shares duplicate input requests', async () => {
  const wallet = new TestWallet()
  let resolveParent!: (transaction: ElectrumTransaction) => void
  const parent = new Promise<ElectrumTransaction>(resolve => {
    resolveParent = resolve
  })
  const parentHash = 'test-parent'
  const parentDetails = { txid: parentHash, vin: [], vout: [] }
  wallet.getTransaction.mockImplementationOnce(async () => ({
    txid: transactionHash,
    vin: [{ txid: parentHash, vout: 0 }, { txid: parentHash, vout: 1 }],
    vout: [{ n: 0, value: 1, scriptPubKey: { address: receiveAddress } }]
  })).mockImplementationOnce(() => parent)

  try {
    await wallet.fetchTxHistory()
    expect(wallet.getTxHistory()).toHaveLength(1)
    expect(wallet.info?.wallet.electrumHistoryProgress).toEqual({ stage: 'details', completed: 0, total: 1 })

    const duplicate = wallet.readTransaction(parentHash)
    expect(wallet.getTransaction).toHaveBeenCalledTimes(2)
    resolveParent(parentDetails)
    await duplicate
    await wallet.finishHistory()
    expect(wallet.info?.wallet.electrumHistoryProgress).toBeUndefined()
    expect(wallet.info?.wallet.electrumSyncingHistory).toBe(false)
  } finally {
    resolveParent(parentDetails)
    wallet.close()
  }
})
