#!/usr/bin/env bash
# checksum.sh <file>... > checksums.tsv  (file, cksum, bytes)
set -euo pipefail
for f in "$@"; do cksum "$f" | awk -v f="$f" '{ print f "\t" $1 "\t" $2 }'; done
