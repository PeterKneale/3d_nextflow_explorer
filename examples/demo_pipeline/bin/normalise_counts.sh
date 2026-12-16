#!/usr/bin/env bash
# normalise_counts.sh <sample> <counts.tsv> <scale> > normalised.tsv  (gene_id, sample, count, scaled)
set -euo pipefail
awk -F '\t' -v sample="$1" -v scale="$3" 'NR == FNR { if (FNR > 1) total += $2; next }
    FNR == 1 { print "gene_id\tsample\tcount\tscaled"; next }
    { printf "%s\t%s\t%d\t%.2f\n", $1, sample, $2, total ? scale * $2 / total : 0 }' "$2" "$2"
