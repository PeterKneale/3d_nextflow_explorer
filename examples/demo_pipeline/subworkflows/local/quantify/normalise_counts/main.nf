process NORMALISE_COUNTS {
    tag "${meta.id}"
    label 'small'

    input:
    tuple val(meta), path(counts)

    output:
    tuple val(meta), path("*.normalised.tsv"), emit: counts

    script:
    def scale = task.ext.scale ?: 1000
    """
    normalise_counts.sh ${meta.id} ${counts} ${scale} > ${meta.id}.normalised.tsv
    """
}
