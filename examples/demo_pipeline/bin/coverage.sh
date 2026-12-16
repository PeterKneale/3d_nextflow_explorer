#!/usr/bin/env bash
# coverage.sh <index.tsv> <alignments.tsv> > coverage.tsv  (contig, length, reads, covered bases)
set -euo pipefail
awk -F '\t' 'NR == FNR { len[$1] = $2; order[++n] = $1; next }
    $2 != "*" { reads[$2]++; for (p = $3; p < $3 + $4; p++) if (!seen[$2, p]++) covered[$2]++ }
    END { print "contig\tlength\treads\tcovered_bases"; for (i = 1; i <= n; i++) { c = order[i]; print c "\t" len[c] "\t" reads[c] + 0 "\t" covered[c] + 0 } }' "$1" "$2"
