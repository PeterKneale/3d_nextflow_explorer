#!/usr/bin/env bash
# summary_report.sh <title> <matrix.tsv> <stats.tsv>... > report.html
set -euo pipefail
title="$1"; matrix="$2"; shift 2
table() { awk -F '\t' 'BEGIN { print "<table>" } { printf "<tr>"; for (i = 1; i <= NF; i++) printf (NR == 1 ? "<th>%s</th>" : "<td>%s</td>"), $i; print "</tr>" } END { print "</table>" }' "$1"; }
echo "<html><head><title>${title}</title></head><body><h1>${title}</h1>"
echo "<h2>Counts</h2>"; table "$matrix"
for f in "$@"; do echo "<h2>${f}</h2>"; table "$f"; done
echo "</body></html>"
