#!/usr/bin/env bash
# Extract target files from the same distribution used for this build.
set -euo pipefail
cd "$(dirname "$0")"
(cd source && sha256sum -c SHA256SUMS)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
dpkg-deb -x source/sdcc-libraries_4.2.0+dfsg-1_all.deb "$work"
sdcc="$work/usr/share/sdcc"
mkdir -p lib include
cp "$sdcc"/lib/small/*.lib lib/
for header in "$sdcc"/include/*.h; do
  case "$(basename "$header")" in tinibios.h|ds80c390.h) continue ;; esac
  cp "$header" include/
done
cp "$sdcc"/include/mcs51/{8051,8052,compiler}.h include/
