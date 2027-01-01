import { EventEmitter } from 'events'
import ElectrumXClient from '@/walletManager/electrumx/ElectrumXClient'
import { normalizeElectrumServer } from '@/utils/electrumServers'
import { TESTNET_GENESIS } from '@/walletManager/electrumx/testnet'

jest.mock('electron-log', () => ({ info: jest.fn(), warn: jest.fn() }))

class MockSocket extends EventEmitter {
  public methods: string[] = []
  public destroyed = false
  public rejectHandshake = false
  public genesis: string | undefined

  public setTimeout (): void {}

  public destroy (): void {
    this.destroyed = true
  }

  public write (payload: string): void {
    const { id, method } = JSON.parse(payload)
    this.methods.push(method)
    const reply = method === 'server.version' && this.rejectHandshake
      ? { id, error: { message: 'excessive resource usage' } }
      : { id, result: method === 'server.features' ? { genesis_hash: this.genesis } : null }

    setImmediate(() => this.emit('data', Buffer.from(JSON.stringify(reply) + '\n')))
  }
}

class TestClient extends ElectrumXClient {
  public sockets: MockSocket[] = []
  public rejectHandshake = false
  public genesis: string | undefined

  protected async createSocket (): ReturnType<ElectrumXClient['createSocket']> {
    const socket = new MockSocket()
    socket.rejectHandshake = this.rejectHandshake
    socket.genesis = this.genesis
    this.sockets.push(socket)
    return socket as any
  }

  protected toScriptHash (address: string): string {
    return address
  }
}

test.each([TESTNET_GENESIS, 'wrong-chain'])('checks the testnet genesis before sending wallet queries: %s', async (genesis) => {
  const client = new TestClient(normalizeElectrumServer({ host: `${genesis}.test`, port: 51001 }), true, TESTNET_GENESIS)
  client.genesis = genesis
  try {
    if (genesis === TESTNET_GENESIS) {
      await client.subscribeAddress('test-address', jest.fn())
      expect(client.sockets[0].methods).toEqual(['server.version', 'server.features', 'blockchain.scripthash.subscribe'])
    } else {
      await expect(client.subscribeAddress('test-address', jest.fn())).rejects.toThrow('not on Verge testnet')
      expect(client.sockets[0].methods).toEqual(['server.version', 'server.features'])
      expect(client.sockets[0].destroyed).toBe(true)
    }
  } finally {
    client.close()
  }
})

test('shares one handshake and restores subscriptions when all request slots are occupied', async () => {
  const server = normalizeElectrumServer({ host: 'restore.test', port: 50002 })
  const client = new TestClient(server)
  try {
    await client.subscribeAddress('test-address', jest.fn())
    client.sockets[0].emit('end')

    await Promise.all([client.ping(), client.ping(), client.ping(), client.ping()])
    await client.subscribeAddress('test-address', jest.fn())
    expect(client.sockets).toHaveLength(2)
    expect(client.sockets[1].methods).toEqual([
      'server.version',
      'server.ping', 'server.ping', 'server.ping', 'server.ping',
      'blockchain.scripthash.subscribe'
    ])
  } finally {
    client.close()
  }
})

test('closes a rejected handshake and backs off across wallets using the same server route', async () => {
  const server = normalizeElectrumServer({ host: 'cooldown.test', port: 50002 })
  const first = new TestClient(server)
  const second = new TestClient(server)
  const clock = jest.spyOn(Date, 'now').mockReturnValue(1000)

  try {
    first.rejectHandshake = true
    await expect(first.ping()).rejects.toThrow('excessive resource usage')
    expect(first.sockets[0].destroyed).toBe(true)
    await expect(second.ping()).rejects.toThrow('cooldown')
    expect(second.sockets).toHaveLength(0)

    clock.mockReturnValue(122000)
    await expect(second.ping()).resolves.toBe('ok')
    expect(second.sockets[0].methods).toEqual(['server.version', 'server.ping'])
  } finally {
    clock.mockRestore()
    first.close()
    second.close()
  }
})

test('shares an in-flight transaction request across clients on the same route', async () => {
  const server = normalizeElectrumServer({ host: 'shared-transaction.test', port: 50002 })
  const first = new TestClient(server)
  const second = new TestClient(server)
  const direct = new TestClient(server, false)
  const method = 'blockchain.transaction.get'

  try {
    await Promise.all([
      first.getTransaction('abc'),
      second.getTransaction('abc'),
      second.getTransaction('abc', false),
      direct.getTransaction('abc')
    ])

    expect(first.sockets[0].methods).toEqual(['server.version', method])
    expect(second.sockets[0].methods).toEqual(['server.version', method])
    expect(direct.sockets[0].methods).toEqual(['server.version', method])

    await second.getTransaction('abc')
    expect(second.sockets[0].methods).toEqual(['server.version', method, method])
  } finally {
    first.close()
    second.close()
    direct.close()
  }
})
