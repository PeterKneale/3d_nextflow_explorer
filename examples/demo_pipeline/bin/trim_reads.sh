#!/usr/bin/env bash
# trim_reads.sh <reads.fq> <trim_bases> <min_length> <out.fq> > log
set -euo pipefail
awk -v trim="$2" -v min="$3" -v out="$4" '
    NR % 4 == 1 { id = $0 }
    NR % 4 == 2 { seq = substr($0, 1, length($0) - trim) }
    NR % 4 == 0 {
        if (length(seq) >= min && seq !~ /^N+$/) { print id "\n" seq "\n+\n" substr($0, 1, length(seq)) > out; kept++ }
        else dropped++
    }
    END { printf "kept\t%d\ndropped\t%d\n", kept, dropped }' "$1"
