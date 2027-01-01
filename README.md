<p align="center">
  <img src="./vergeslim.png" alt="Verge Slim header">
</p>

<p align="center">
  <a href="https://github.com/vergecurrency/VergeSlim/actions" target="_blank"><img src="https://github.com/vergecurrency/VergeSlim/actions/workflows/ci.yml/badge.svg"></a>
  <img src="https://img.shields.io/badge/status-beta-orange.svg">
  <img src="https://img.shields.io/badge/macOS-15+-blue.svg">
  <img src="https://img.shields.io/badge/Windows-^10-lightblue.svg">
  <img src="https://img.shields.io/badge/Ubuntu-24.04-orange.svg">
  <img src="https://img.shields.io/badge/license-MIT-blue.svg">
  <img src="https://img.shields.io/badge/node.js-24-blue.svg">
</p>

### based on MyVergies, originally created by: Swen Van Zanten

Verge Slim is an easy-to-use, secure, light-weight wallet for your Windows/Linux/macOS computer. With **Tor** integrated you can be sure your wallet communication is private! 💪

## Features:

* Sending and receiving XVG
* Store addresses in an address book
* Tor integrated
* Price statistics in different fiat currencies
* Private keys are yours
* Possibility to choose your own wallet service
* Uses No-KYC Stealth Ex over Tor

## Testnet wallets

Create a testnet wallet in Settings, then open its Receive page to choose Legacy or Post-quantum (ML-DSA-44). Both use the existing 18-word ElectrumX seed and passphrase. The wallet tracks and spends both formats together; switching the receive format does not change existing addresses.

## Local Development

If you want to help with development, use this setup:

1. Fork the project, and clone it to your local machine.

2. Use Node 22+ and npm 10 (recommended).
```bash
node -v
npm -v
```

3. Install Linux dependencies (Linux only):

Ubuntu/Debian:
```bash
sudo apt update
sudo apt install -y pkg-config libsecret-1-dev
```

Red Hat:
```bash
sudo yum install libsecret-devel
```

Arch Linux:
```bash
sudo pacman -S libsecret
```

4. Install npm dependencies:
```bash
npm ci
```

5. Run a local instance with hot reload:
```bash
npm run electron:serve
```

6. Run tests locally:
```bash
npm test
```

## Packaging / Build

Use these scripts from the project root:

```bash
# Linux AppImage
npm run electron:build:linux

# Windows portable .exe from Linux
npm run electron:build:win
```

Artifacts are written to `dist_electron/`.

Release CI builds separate macOS DMGs: the unsuffixed DMG is for Intel (x64);
the `-arm64.dmg` is for Apple Silicon. Both go through signing and notarization.
Linux x64 keeps the AppImage. Debian 13 desktop users can install the
`-amd64.deb` or `-arm64.deb` matching `dpkg --print-architecture` with
`sudo apt install ./<downloaded-file>.deb`. The ARM64 package is also the
target for **64-bit Raspberry Pi OS (Trixie) Desktop**, not 32-bit Pi OS.

Build Debian packages on the matching native architecture:

```bash
npm run electron:build -- --linux deb --x64 --publish never
# On an ARM64 Linux host instead:
npm run electron:build -- --linux deb --arm64 --publish never
```

### Linux Runtime Note

Some Linux environments require launching the wallet with `--no-sandbox`.

Example:

```bash
./Verge\ Slim-1.1.0.AppImage --no-sandbox
```

Please setup your own local VWS instance to test your changes against. You can checkout [the bitcore repository](https://github.com/vergecurrency/bitcore) and setup an instance [using docker](https://github.com/vergecurrency/bitcore/blob/main/Docker.md).

## Tor Notes

This repository includes x86 platform Tor binaries under `public/bin/Tor`.
For ARM64 macOS and Linux, the packaging hook stages Tor, Lyrebird, and
their native libraries from a SHA-256-pinned Tor Project expert bundle.
Only the build machine downloads the bundle; the installed wallet does not.

Please do not replace Tor with a system binary for normal development. The app is configured to use the repository-provided Tor assets in packaged builds and during runtime install.

Lyrebird pluggable transport binaries are bundled under `public/bin/Tor/pluggable_transports/<platform>`. During runtime install, the current platform binary is copied to `Tor/pluggable_transports/lyrebird` or `lyrebird.exe`. If direct Tor startup fails, Verge Slim retries Tor with Lyrebird bridges from `pt_config.json`.

Bridge fallback can be overridden without rebuilding by setting `VERGESLIM_TOR_BRIDGE_TYPE` or `VERGESLIM_TOR_BRIDGES`. Multiple bridge lines in `VERGESLIM_TOR_BRIDGES` can be separated by newlines or `;;`.

### Docs Website

Build the static docs site:

```bash
npm run docs:build
```

## Build With

* [Vue.js](https://github.com/vuejs/vue) - Vue.js is a progressive, incrementally-adoptable JavaScript framework for building UI on the web
* [Electron](https://github.com/github/electron) - Build cross-platform desktop apps with JavaScript, HTML, and CSS
* [Vue CLI](https://github.com/vuejs/vue-cli) - The renderer build uses Vue CLI with webpack 5
* [Electron Builder](https://github.com/electron-userland/electron-builder) - Packaging is handled directly without the old Vue Electron plugin layer
* [Tor](https://dist.torproject.org/torbrowser/) - The intergration of Tor (expert bundle binary) makes sure your transactions are private

### Community

* [Telegram](https://t.me/officialxvg)
* [Discord](https://discord.gg/vergecurrency)
* [Twitter](https://x.com/vergecurrency)
* [Facebook](https://www.facebook.com/VERGEcurrency/)
* [Reddit](https://www.reddit.com/r/vergecurrency/)

## Contributing

Please read [CONTRIBUTING.md](CONTRIBUTING.md) for details on our code of conduct, and the process for submitting pull requests to us.

