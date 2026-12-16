#!/usr/bin/env bash
# count_features.sh <annotation.gtf> <alignments.tsv> > counts.tsv  (gene_id, count): a read counts where it starts
set -euo pipefail
awk -F '\t' 'NR == FNR { if ($3 != "gene") next; match($9, /gene_id "[^"]+"/); g = substr($9, RSTART + 9, RLENGTH - 10)
                         genes[++n] = g; chr[g] = $1; s[g] = $4; e[g] = $5; next }
    $2 != "*" { for (i = 1; i <= n; i++) { g = genes[i]; if ($2 == chr[g] && $3 >= s[g] && $3 <= e[g]) count[g]++ } }
    END { print "gene_id\tcount"; for (i = 1; i <= n; i++) print genes[i] "\t" count[genes[i]] + 0 }' "$1" "$2"
