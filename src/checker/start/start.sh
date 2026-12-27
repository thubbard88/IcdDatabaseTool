#!/bin/sh
# Starts icd-checker only when its file is the one with this SHA-256:  start.sh <sha256> --host <host> --database <name> ...
# The sum is the one that the release policy of the project names. Take it from there, and not from the file.
set -eu
file="$(cd "$(dirname "$0")" && pwd)/icd-checker.js"
want="${1:-}"
if [ "${#want}" -ne 64 ]; then
  echo "Give the SHA-256 of the checker first, as the release policy names it. Nothing was started." >&2
  exit 2
fi
shift
if command -v sha256sum >/dev/null 2>&1; then have="$(sha256sum < "$file")"; else have="$(shasum -a 256 < "$file")"; fi
have="${have%% *}"
if [ "$have" != "$want" ]; then
  echo "$file has the SHA-256 $have, and not $want. Nothing was started." >&2
  exit 30
fi
exec "${NODE:-node}" "$file" "$@"
