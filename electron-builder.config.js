const pkg = require('./package.json')
const [majorVersion = '0', minorVersion = '0', patchVersion = '0'] = pkg.version.split('.')
const releaseVersion = Number(patchVersion) > 0
  ? pkg.version
  : `${majorVersion}.${minorVersion}`

module.exports = {
  productName: 'VergeSlim',
  appId: 'com.github.vergecurrency.myvergies',
  directories: {
    output: 'dist_electron'
  },
  files: [
    'dist_electron/bundled/**/*',
    'dist_electron/icons/**/*',
    '!dist_electron/bundled/**/*.map'
  ],
  publish: [
    {
      provider: 'github',
      owner: 'vergecurrency',
      repo: 'VergeSlim'
    }
  ],
  asar: true,
  beforePack: async ({ electronPlatformName, arch }) => {
    const { Arch } = require('builder-util')
    if (arch === Arch.arm64 && ['linux', 'darwin'].includes(electronPlatformName)) {
      if (process.platform !== electronPlatformName || process.arch !== 'arm64') {
        throw new Error('Build ARM64 packages on a native ARM64 runner to verify the bundled helpers')
      }
      require('child_process').execFileSync('bash', ['scripts/stage-arm-tor.sh', electronPlatformName], { stdio: 'inherit' })
    }
  },
  asarUnpack: [
    'dist_electron/bundled/bin/**/*'
  ],
  extraResources: [
    {
      from: 'dist_electron/icons/icon.png',
      to: 'icon.png'
    }
  ],
  mac: {
    darkModeSupport: true,
    hardenedRuntime: true,
    gatekeeperAssess: false,
    entitlements: 'dist_electron/entitlements.mac.plist',
    entitlementsInherit: 'dist_electron/entitlements.mac.plist',
    icon: 'dist_electron/icons/Icon.icns'
  },
  win: {
    icon: 'dist_electron/icons/icon.ico',
    signExecutable: false,
    target: [
      {
        target: 'nsis',
        arch: [
          'x64',
          'ia32'
        ]
      }
    ]
  },
  linux: {
    icon: 'dist_electron/icons',
    artifactName: `VergeSlim-v${releaseVersion}.\${ext}`
  },
  deb: {
    artifactName: `VergeSlim-v${releaseVersion}-\${arch}.\${ext}`,
    depends: ['libgtk-3-0t64', 'libnotify4', 'libnss3', 'libxss1', 'libxtst6', 'xdg-utils', 'libatspi2.0-0t64', 'libuuid1', 'libsecret-1-0', 'libasound2t64', 'libgbm1']
  },
  nsis: {
    oneClick: false,
    allowToChangeInstallationDirectory: true,
    artifactName: `VergeSlim-Setup-v${releaseVersion}.\${ext}`
  },
  portable: {
    artifactName: `VergeSlim-v${releaseVersion}.\${ext}`
  },
  dmg: {
    sign: false,
    icon: null,
    background: 'dist_electron/icons/background.png',
    artifactName: `VergeSlim-v${releaseVersion}.\${ext}`,
    contents: [
      {
        x: 410,
        y: 150,
        type: 'link',
        path: '/Applications'
      },
      {
        x: 130,
        y: 150,
        type: 'file'
      }
    ]
  },
  afterSign: 'dist_electron/notarize.js'
}
