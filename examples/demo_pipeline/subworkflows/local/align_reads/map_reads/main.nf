process MAP_READS {
    tag "${meta.id}"
    label 'large'

    input:
    tuple val(meta), path(reads)
    path index

    output:
    tuple val(meta), path("*.aligned.tsv"), emit: alignments

    script:
    """
    map_reads.sh ${index} ${reads} > ${meta.id}.aligned.tsv
    """
}
