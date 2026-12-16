#!/usr/bin/env bash
# alignment_stats.sh <sample> <alignments.tsv> > stats.tsv
set -euo pipefail
awk -F '\t' -v sample="$1" '{ total++; if ($2 != "*") mapped++ }
    END { printf "sample\treads\tmapped\tmapped_pct\n%s\t%d\t%d\t%.1f\n", sample, total, mapped, total ? 100 * mapped / total : 0 }' "$2"
