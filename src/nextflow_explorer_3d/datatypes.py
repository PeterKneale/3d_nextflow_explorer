"""Guess what kind of data a port carries from its file patterns and names."""

from __future__ import annotations

import re
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from .model import PortElement

# Checked in order: the first rule whose pattern matches any hint wins.
_RULES: list[tuple[str, str]] = [
    ("versions", r"versions"),
    ("log", r"\blog\b|\.log|_log"),
    ("alignment", r"bam|cram|\.sam\b|\bsam\b|\bbai\b|\.bai|\.csi|crai|align"),
    ("reads", r"fastq|\bfq\b|\.fq|reads"),
    ("variants", r"vcf|bcf|variant"),
    ("annotation", r"\bbed\b|\.bed|gtf|gff|annotation|junc"),
    ("reference", r"fasta|\bfa\b|\.fa\b|fai|assembly|genome|reference|index"),
    ("report", r"html|zip|report|json|png|pdf|multiqc|yaml|yml"),
    ("table", r"tsv|csv|txt|count|table|summary|stats|xls|metrics"),
]
_COMPILED = [(name, re.compile(pattern, re.I)) for name, pattern in _RULES]

DATA_TYPES = [name for name, _ in _RULES] + ["value", "file"]


def infer_data_type(hints: list[str], elements: list[PortElement] | None = None) -> str:
    text = " ".join(hints)
    for name, pattern in _COMPILED:
        if pattern.search(text):
            return name
    if elements and all(e.qualifier in ("val", "env", "eval", "each") for e in elements):
        return "value"
    return "file"
