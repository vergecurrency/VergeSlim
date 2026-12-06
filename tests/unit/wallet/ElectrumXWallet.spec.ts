import ElectrumXWallet from '@/walletManager/ElectrumXWallet'
import AddressInfo from '@/walletManager/models/AddressInfo'
import { normalizeElectrumServer } from '@/utils/electrumServers'

const receiveAddress = 'test-receive-address'
const transactionHash = 'test-transaction'

class TestWallet extends ElectrumXWallet {
  public history = [{ txHash: transactionHash, height: 0 }]
  public getTransaction = jest.fn(async () => ({
    txid: transactionHash,
    vin: [],
    vout: [{ n: 0, value: 1, scriptPubKey: { address: receiveAddress } }]
  }))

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

    jest.spyOn(this.client, 'getHistory').mockImplementation(async () => this.history)
    jest.spyOn(this.client, 'getTransaction').mockImplementation(this.getTransaction)
    this.setElectrumConnectionState(true)
  }

  protected async ensureAddressSpace (): Promise<AddressInfo[]> {
    return [{ address: receiveAddress, path: 'm/0/0' } as AddressInfo]
  }

  protected scheduleAddressSubscriptions (): void {}

  public async finishHistory (): Promise<void> {
    await this.txClassificationPromise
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
