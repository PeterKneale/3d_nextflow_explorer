process COUNT_FEATURES {
    tag "${meta.id}"
    label 'medium'

    input:
    tuple val(meta), path(alignments)
    path annotation

    output:
    tuple val(meta), path("*.counts.tsv"), emit: counts

    script:
    """
    count_features.sh ${annotation} ${alignments} > ${meta.id}.counts.tsv
    """
}
