import ElectrumXWallet from '@/walletManager/ElectrumXWallet'
import AddressInfo from '@/walletManager/models/AddressInfo'
import { normalizeElectrumServer } from '@/utils/electrumServers'

const receiveAddress = 'test-receive-address'
const changeAddress = 'test-change-address'
const transactionHash = 'test-transaction'

class TestWallet extends ElectrumXWallet {
  public history = [{ txHash: transactionHash, height: 0 }]
  public getTransaction = jest.fn(async () => ({
    txid: transactionHash,
    vin: [],
    vout: [{ n: 0, value: 1, scriptPubKey: { address: receiveAddress } }]
  }))
  public getBalance = jest.fn(async (_address: string) => ({ confirmed: 0, unconfirmed: 0 }))
  public getHistory = jest.fn(async (address: string) => address === receiveAddress ? this.history : [])
  public ping = jest.fn(async () => 'ok')
  public connected = true

  constructor () {
    super({
      identifier: 'test-wallet',
      name: 'Test wallet',
      coin: 'xvg',
      network: 'livenet',
      color: '',
      paperkey: '',
      passphrase: '',
      singleAddress: true
    }, normalizeElectrumServer({ host: 'history.test', port: 50002 }))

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
