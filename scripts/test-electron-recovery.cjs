// Run from the repository root with the candidate Electron installed separately.
const { spawnSync } = require('child_process')
const path = require('path')

const electron = require(path.resolve(process.argv[2] || 'node_modules/electron'))
const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1', VERGE_LIVE_PQ: '0', VERGE_CORE_TX: '' }

function run (args) {
  const result = spawnSync(electron, args, { env, stdio: 'inherit' })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status || 1)
}

run(['-e', `
  console.log('Electron', process.versions.electron, 'Node', process.versions.node)
  for (const name of ['bitcore-lib', 'bitcore-mnemonic', 'bitcore-wallet-client-xvg',
    '@noble/post-quantum/ml-dsa', 'keytar', 'deasync']) require(name)
`])
run([require.resolve('jest/bin/jest'), '--runInBand', '--silent', '--runTestsByPath',
  'tests/unit/wallet/RecoveryCompatibility.spec.ts', 'tests/unit/wallet/ElectrumTestnet.spec.ts'])
