#!/usr/bin/env bash
# merge_counts.sh <normalised.tsv>... > matrix.tsv  (one row per gene, one column per sample)
set -euo pipefail
awk -F '\t' 'FNR == 1 { next }
    { if (!($1 in row)) genes[++n] = $1; row[$1] = 1; if (!($2 in col)) samples[++m] = $2; col[$2] = 1; v[$1, $2] = $4 }
    END { printf "gene_id"; for (j = 1; j <= m; j++) printf "\t%s", samples[j]; print ""
          for (i = 1; i <= n; i++) { printf "%s", genes[i]; for (j = 1; j <= m; j++) printf "\t%s", v[genes[i], samples[j]]; print "" } }' "$@"
