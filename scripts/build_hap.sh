#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
# Reusable unsigned HarmonyOS HAP build helper. Requires locally installed
# HarmonyOS Command Line Tools (official download) and JDK 17 (or JDK 21 for CLI >= 26.0.0).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MODE="release"
CHECK_ONLY=0
OUT_DIR="${OUT_DIR:-$(dirname "$ROOT")/doujiangide-hap-out}"
CLI_DIR="${COMMANDLINE_TOOL_DIR:-}"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --cli) CLI_DIR="$2"; shift 2 ;;
    --out) OUT_DIR="$2"; shift 2 ;;
    --debug) MODE="debug"; shift ;;
    --release) MODE="release"; shift ;;
    --check) CHECK_ONLY=1; shift ;;
    -h|--help)
      echo "Usage: $0 [--cli <commandline-tools-root>] [--out <output-dir>] [--release|--debug] [--check]"
      echo "Env: COMMANDLINE_TOOL_DIR, JAVA_HOME, OUT_DIR"
      exit 0
      ;;
    *) echo "Unknown argument: $1" >&2; exit 2 ;;
  esac
done

# Auto-detect isolated user installs without modifying system-wide config.
if [[ -z "${JAVA_HOME:-}" ]]; then
  for cand in "$HOME/.local/opt/jdk-21" "$HOME/.local/opt/temurin-jdk-21" "$HOME/.local/opt/jdk-17" "$HOME/.local/opt/temurin-jdk-17"; do
    if [[ -x "$cand/bin/java" ]]; then
      export JAVA_HOME="$cand"
      break
    fi
  done
fi
if [[ -n "${JAVA_HOME:-}" && -x "$JAVA_HOME/bin/java" ]]; then
  export PATH="$JAVA_HOME/bin:$PATH"
fi

if [[ -z "$CLI_DIR" ]]; then
  for cand in "$HOME/.local/opt/command-line-tools" "$HOME/.local/opt/commandline-tools"; do
    if [[ -d "$cand" ]]; then
      CLI_DIR="$cand"
      break
    fi
  done
fi

# Accept either the directory containing command-line-tools/ or command-line-tools/ itself.
if [[ -n "$CLI_DIR" && -d "$CLI_DIR/command-line-tools/bin" ]]; then
  CLI_ROOT="$CLI_DIR/command-line-tools"
else
  CLI_ROOT="$CLI_DIR"
fi

MISSING=0
echo "=== Environment check ==="
echo "Repo: $ROOT ($(git -C "$ROOT" rev-parse --short HEAD 2>/dev/null || echo 'no-git'))"
AVAIL_KB="$(df -Pk "$ROOT" | awk 'NR==2{print $4}')"
MEM_MB="$(awk '/MemTotal/{printf "%d", $2/1024}' /proc/meminfo 2>/dev/null || echo 0)"
echo "Disk free: $((AVAIL_KB / 1024)) MiB | RAM: ${MEM_MB} MiB"
if [[ "$MEM_MB" -gt 0 && "$MEM_MB" -lt 4096 ]]; then
  echo "WARN: RAM < 4 GiB; Huawei recommends >= 8 GiB. Using --no-daemon and capped heap."
fi

if command -v java >/dev/null 2>&1; then
  echo "OK java: $(java -version 2>&1 | head -n 1)"
else
  echo "MISSING: java (JDK 17 for CLI < 26.0.0, JDK 21 for CLI >= 26.0.0)"
  MISSING=1
fi

HVIGOR_CMD=()
OHPM_BIN=""
NODE_BIN=""
if [[ -n "$CLI_ROOT" && -d "$CLI_ROOT" ]]; then
  export PATH="$CLI_ROOT/bin:$CLI_ROOT/tool/node/bin:$CLI_ROOT/sdk/default/openharmony/toolchains:$PATH"
  if [[ -x "$CLI_ROOT/bin/hvigorw" ]]; then
    HVIGOR_CMD=("$CLI_ROOT/bin/hvigorw")
  elif [[ -f "$CLI_ROOT/hvigor/hvigor/bin/hvigor.js" ]]; then
    HVIGOR_CMD=(node "$CLI_ROOT/hvigor/hvigor/bin/hvigor.js")
  fi
  [[ -x "$CLI_ROOT/bin/ohpm" ]] && OHPM_BIN="$CLI_ROOT/bin/ohpm"
  command -v node >/dev/null 2>&1 && NODE_BIN="$(command -v node)"
fi

if [[ "${#HVIGOR_CMD[@]}" -gt 0 ]]; then
  echo "OK hvigor: ${HVIGOR_CMD[*]}"
else
  echo "MISSING: HarmonyOS Command Line Tools (hvigorw / hvigor.js)"
  echo "  Download: https://developer.huawei.com/consumer/cn/download/command-line-tools-for-hmos"
  MISSING=1
fi
if [[ -n "$OHPM_BIN" ]]; then
  echo "OK ohpm: $OHPM_BIN"
else
  echo "MISSING: ohpm"
  MISSING=1
fi
if [[ -n "$NODE_BIN" ]]; then
  echo "OK node: $($NODE_BIN -v)"
fi

if [[ "$CHECK_ONLY" -eq 1 ]]; then
  [[ "$MISSING" -eq 0 ]] && { echo "CHECK OK"; exit 0; } || { echo "CHECK INCOMPLETE"; exit 1; }
fi
if [[ "$MISSING" -ne 0 ]]; then
  echo "Cannot build unsigned HAP: install required components above and re-run." >&2
  exit 1
fi

# Never alter signingConfigs or access signing keys.
if grep -q '"signingConfigs": *\[[^]]' "$ROOT/build-profile.json5"; then
  echo "WARN: signingConfigs is non-empty in build-profile.json5; verify before distributing." >&2
fi

export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=1024}"
export DEVECO_SDK_HOME="${DEVECO_SDK_HOME:-$CLI_ROOT/sdk}"

echo "=== Install HarmonyOS dependencies (ohpm) ==="
(cd "$ROOT" && "$OHPM_BIN" install --all)

echo "=== Build unsigned HAP ($MODE) ==="
(
  cd "$ROOT"
  "${HVIGOR_CMD[@]}" --mode module \
    -p module=entry@default \
    -p product=default \
    -p buildMode="$MODE" \
    clean assembleHap --no-daemon
)

HAP_SRC="$ROOT/entry/build/default/outputs/default/entry-default-unsigned.hap"
if [[ ! -f "$HAP_SRC" ]]; then
  echo "ERROR: Expected unsigned HAP not found at $HAP_SRC" >&2
  exit 1
fi

mkdir -p "$OUT_DIR"
COMMIT="$(git -C "$ROOT" rev-parse --short HEAD 2>/dev/null || echo 'unknown')"
HAP_DST="$OUT_DIR/doujiangide-${COMMIT}-${MODE}-unsigned.hap"
cp -f "$HAP_SRC" "$HAP_DST"

echo "=== Verify HAP metadata & embedded assets ==="
python3 "$ROOT/scripts/check_repo.py" "$HAP_DST"

echo "=== Deliverable ==="
echo "Path: $HAP_DST"
echo "Size: $(stat -c%s "$HAP_DST") bytes"
echo "SHA256: $(sha256sum "$HAP_DST" | awk '{print $1}')"
echo "Signed: unsigned"
echo "Commit: $(git -C "$ROOT" rev-parse HEAD 2>/dev/null || echo 'unknown')"
