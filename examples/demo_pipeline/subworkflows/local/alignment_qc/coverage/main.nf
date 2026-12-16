process COVERAGE {
    tag "${meta.id}"
    label 'small'

    input:
    tuple val(meta), path(alignments)
    path index

    output:
    tuple val(meta), path("*.coverage.tsv"), emit: coverage

    script:
    """
    coverage.sh ${index} ${alignments} > ${meta.id}.coverage.tsv
    """
}
