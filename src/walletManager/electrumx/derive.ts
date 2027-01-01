// @ts-ignore
import Mnemonic from 'bitcore-mnemonic'
// @ts-ignore
import Bitcore from 'bitcore-lib'

const ACCOUNT_DERIVATION_PATH = "m/44'/77'/0'"
const TESTNET_ACCOUNT_DERIVATION_PATH = "m/44'/1'/0'"

// bitcore-lib-xvg ships Bitcoin's testnet prefixes. Register Verge's separately.
export const VERGE_TESTNET = Bitcore.Networks.get('verge-testnet') || Bitcore.Networks.add({
  name: 'verge-testnet',
  alias: 'verge-test',
  pubkeyhash: 115,
  scripthash: 198,
  privatekey: 243,
  xpubkey: 0x043587cf,
  xprivkey: 0x04358394
})

export interface DerivedElectrumAddress {
  address: string
  path: string
  publicKeys: string[]
  isChange: boolean
}

export interface DerivedElectrumPrivateKey {
  path: string
  privateKey: any
}

export const getElectrumAccountDerivationPath = (network = 'livenet'): string => {
  return network === 'testnet' ? TESTNET_ACCOUNT_DERIVATION_PATH : ACCOUNT_DERIVATION_PATH
}

export const createElectrumAccountPrivateKey = (mnemonic: string, mnemonicPassphrase = '', network = 'livenet') => {
  const words = String(mnemonic || '').trim()
  const code = new Mnemonic(words)
  return code.toHDPrivateKey(mnemonicPassphrase || '', network).deriveChild(getElectrumAccountDerivationPath(network))
}

export const deriveElectrumAddressAt = (
  mnemonic: string,
  mnemonicPassphrase: string,
  change: 0 | 1,
  index: number,
  network = 'livenet'
): DerivedElectrumAddress => {
  return createLegacyAddressDeriver(mnemonic, mnemonicPassphrase, network)(change, index)
}

// Address discovery only needs public keys below the hardened account path.
export const createLegacyAddressDeriver = (mnemonic: string, passphrase: string, network: string) => {
  const account = createElectrumAccountPrivateKey(mnemonic, passphrase, network).hdPublicKey
  const branches = [account.deriveChild(0), account.deriveChild(1)]
  return (change: 0 | 1, index: number): DerivedElectrumAddress => {
    const publicKey = branches[change].deriveChild(index).publicKey
    return {
      address: Bitcore.Address.fromPublicKey(publicKey, network === 'testnet' ? VERGE_TESTNET : 'livenet').toString(),
      path: `m/${change}/${index}`,
      publicKeys: [publicKey.toString()],
      isChange: change === 1
    }
  }
}

export const deriveElectrumPrivateKeyAt = (
  mnemonic: string,
  mnemonicPassphrase: string,
  change: 0 | 1,
  index: number
): DerivedElectrumPrivateKey => {
  const accountXPriv = createElectrumAccountPrivateKey(mnemonic, mnemonicPassphrase)
  const childPath = `m/${change}/${index}`
  const childKey = accountXPriv.deriveChild(childPath)

  return {
    path: childPath,
    privateKey: childKey.privateKey
  }
}

export const deriveElectrumPrivateKeyForPath = (
  mnemonic: string,
  mnemonicPassphrase: string,
  path: string,
  network = 'livenet'
): DerivedElectrumPrivateKey => {
  const normalizedPath = String(path || '').trim()
  const relativePath = normalizedPath.startsWith('m/') ? normalizedPath : `m/${normalizedPath}`
  const childKey = createElectrumAccountPrivateKey(mnemonic, mnemonicPassphrase, network).deriveChild(relativePath)

  return {
    path: relativePath,
    privateKey: network === 'testnet'
      ? new Bitcore.PrivateKey(childKey.privateKey.toString(), VERGE_TESTNET)
      : childKey.privateKey
  }
}

export const deriveElectrumAddresses = (
  mnemonic: string,
  mnemonicPassphrase: string,
  change: 0 | 1,
  count: number,
  startIndex: number = 0
): DerivedElectrumAddress[] => {
  const addresses: DerivedElectrumAddress[] = []

  for (let index = startIndex; index < startIndex + count; index++) {
    addresses.push(deriveElectrumAddressAt(mnemonic, mnemonicPassphrase, change, index))
  }

  return addresses
}
