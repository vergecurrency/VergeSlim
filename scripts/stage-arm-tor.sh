#!/usr/bin/env bash
set -euo pipefail

# Only replace generated renderer assets. Never modify the checked-in x64 bundle.
dest=dist_electron/bundled/bin/Tor
test -f "$dest/pluggable_transports/pt_config.json"
case "$1" in
  linux)
    os=linux
    digest=e0d3c391e5e94a9052e2a88c3d37548923b6f4a1b6011645d399a0ee7932ce98
    binary=tor
    libs=(libcrypto.so.3 libevent-2.1.so.7 libssl.so.3)
    ;;
  darwin)
    os=macos
    digest=cad68d130daeaa24a10a6dd3c42174f5c20cbc0a91e84a9e0a88422fafebf0c8
    binary=tor.real
    libs=(libevent-2.1.7.dylib)
    ;;
  *) exit 2 ;;
esac

version=16.0.4
base="https://archive.torproject.org/tor-package-archive/torbrowser/$version"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
curl --fail --location --retry 3 "$base/tor-expert-bundle-$os-aarch64-$version.tar.gz" -o "$tmp/bundle"
(cd "$tmp" && printf '%s  bundle\n' "$digest" | shasum -a 256 -c -)
tar -xf "$tmp/bundle" -C "$tmp" tor docs

stage="$tmp/stage"
pt="pluggable_transports/$os-arm64"
mkdir -p "$stage/$pt"
install -m 755 "$tmp/tor/tor" "$stage/$binary"
install -m 755 "$tmp/tor/pluggable_transports/lyrebird" "$stage/$pt/lyrebird"
for lib in "${libs[@]}"; do install -m 755 "$tmp/tor/$lib" "$stage/$lib"; done
cp "$tmp/tor/pluggable_transports/pt_config.json" "$stage/pluggable_transports/"
cp -R "$tmp/docs" "$stage/licenses"

LD_LIBRARY_PATH="$stage" "$stage/$binary" --version
"$stage/$pt/lyrebird" -version
rm -rf "$dest"
mv "$stage" "$dest"
