#!/usr/bin/env bash
# read_stats.sh <sample> <reads.fq> > stats.tsv
set -euo pipefail
awk -v sample="$1" 'NR % 4 == 2 { n++; bases += length($0) }
    END { printf "sample\treads\tbases\tmean_length\n%s\t%d\t%d\t%.1f\n", sample, n, bases, n ? bases / n : 0 }' "$2"
