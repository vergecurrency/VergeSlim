import { deriveElectrumAddressAt } from '@/walletManager/electrumx/derive'
import { pqAccount, withPqKey } from '@/walletManager/electrumx/pq'

// Public zero-entropy BIP39 examples. Expected receive/change addresses were
// recorded before the runtime migration, with no server or keychain involved.
const words = (count: number, last: string) => 'abandon '.repeat(count - 1) + last

test.each([
  [words(12, 'about'), 'DDBxSas734KhMp1Btga3LdwWAc1igSER8o', 'DEirH2GpZSQitpD9AVdcAsFErkgz63ZiaL'],
  [words(18, 'agent'), 'DFU1CZYRG1LFKzdfGWVaLZoH55J2j2z9BP', 'DSsAv9XMiokUd2fSphhKg2RxtgrbmeLbce'],
  [words(24, 'art'), 'DHCD9c9uLJH4pUBZ32ttRPpwKiE8GzCGYt', 'D7Bti6ZPLwkpPnASNcKgEZCm1BkfyBejxA']
])('retains ElectrumX mainnet receive and change addresses (fixture %#)', (phrase, receive, change) => {
  expect(deriveElectrumAddressAt(phrase, '', 0, 0).address).toBe(receive)
  expect(deriveElectrumAddressAt(phrase, '', 1, 0).address).toBe(change)
})

test('retains legacy VWS recovery with the additional passphrase', () => {
  const Client = jest.requireActual('bitcore-wallet-client-xvg')
  const utils = jest.requireActual('bitcore-wallet-client-xvg/lib/common/utils')
  const client = new Client()
  client.seedFromMnemonic(words(12, 'about'), { coin: 'xvg', network: 'livenet', passphrase: 'fixture' })
  const ring = [{ xPubKey: client.credentials.xPubKey }]
  expect(client.credentials.getBaseAddressDerivationPath()).toBe("m/44'/0'/0'")
  expect(utils.deriveAddress('P2PKH', ring, 'm/0/0', 1, 'livenet', 'xvg').address).toBe('DH6HHs92Pg6ZijF19ZWhq1Vx2R61RNJRYA')
  expect(utils.deriveAddress('P2PKH', ring, 'm/1/0', 1, 'livenet', 'xvg').address).toBe('DGyBknu43vjDB1QcMsnq81oHBsDGp6TwLN')
})

test('retains testnet legacy and PQ recovery with a nonempty mnemonic passphrase', () => {
  const phrase = words(18, 'agent')
  const account = pqAccount(phrase, 'fixture')
  try {
    expect(deriveElectrumAddressAt(phrase, 'fixture', 0, 0, 'testnet').address).toBe('oKZJZPc19CrMVN9y9qsLK2D8QYrBAjEoQ2')
    expect(deriveElectrumAddressAt(phrase, 'fixture', 1, 0, 'testnet').address).toBe('oN1mnrpnrwj2PcUuWc2RwvodN78UTJPVPg')
    expect(withPqKey(account, 'm/0/0', (_, address) => address)).toBe('vergeqxtest18pjjsz9sgv7pf2xejkekfga0xt3z38jywmgmeu3spescr4ql944sc2ctph')
    expect(withPqKey(account, 'm/1/0', (_, address) => address)).toBe('vergeqxtest1qhrl6y0ue7ugwvkcg07frl9m7cqmxv78nfarsalckerhs6lz5q0sp5f4jm')
  } finally { account.fill(0) }
})
