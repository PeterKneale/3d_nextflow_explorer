process READ_STATS {
    tag "${meta.id}"
    label 'small'

    input:
    tuple val(meta), path(reads)

    output:
    tuple val(meta), path("*.read_stats.tsv"), emit: stats

    script:
    def prefix = task.ext.prefix ?: "${meta.id}"
    """
    read_stats.sh ${meta.id} ${reads} > ${prefix}.read_stats.tsv
    """
}
