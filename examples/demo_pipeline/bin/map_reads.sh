#!/usr/bin/env bash
# map_reads.sh <index.tsv> <reads.fq> > alignments.tsv  (read, contig, 1-based position, length; * 0 when unmapped)
set -euo pipefail
awk -F '\t' 'NR == FNR { contig[NR] = $1; seq[NR] = $3; n = NR; next }
    FNR % 4 == 1 { id = substr($0, 2) }
    FNR % 4 == 2 {
        hit = 0
        for (i = 1; i <= n && !hit; i++) { p = index(seq[i], $0); if (p) { print id "\t" contig[i] "\t" p "\t" length($0); hit = 1 } }
        if (!hit) print id "\t*\t0\t" length($0)
    }' "$1" "$2"
