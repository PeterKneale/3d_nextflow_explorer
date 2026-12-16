#!/usr/bin/env bash
# index_reference.sh <reference.fa> > index.tsv  (contig, length, sequence)
set -euo pipefail
awk '/^>/ { if (name) print name "\t" length(seq) "\t" seq; name = substr($1, 2); seq = ""; next }
     { seq = seq $0 }
     END { if (name) print name "\t" length(seq) "\t" seq }' "$1"
