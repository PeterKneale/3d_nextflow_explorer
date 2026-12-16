process MERGE_LANES {
    tag "${meta.id}"
    label 'small'

    input:
    tuple val(meta), path(reads)

    output:
    tuple val(meta), path("*.merged.fq"), emit: reads

    script:
    """
    cat ${reads} > ${meta.id}.merged.fq
    """
}
