process ALIGNMENT_STATS {
    tag "${meta.id}"
    label 'small'

    input:
    tuple val(meta), path(alignments)

    output:
    tuple val(meta), path("*.alignment_stats.tsv"), emit: stats

    script:
    """
    alignment_stats.sh ${meta.id} ${alignments} > ${meta.id}.alignment_stats.tsv
    """
}
