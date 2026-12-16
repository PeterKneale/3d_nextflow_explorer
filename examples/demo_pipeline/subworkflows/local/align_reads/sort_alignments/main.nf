process SORT_ALIGNMENTS {
    tag "${meta.id}"
    label 'small'

    input:
    tuple val(meta), path(alignments)

    output:
    tuple val(meta), path("*.sorted.tsv"), emit: alignments

    script:
    def args = task.ext.args ?: ''
    """
    sort ${args} ${alignments} > ${meta.id}.sorted.tsv
    """
}
