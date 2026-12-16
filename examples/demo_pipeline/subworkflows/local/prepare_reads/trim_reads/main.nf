process TRIM_READS {
    tag "${meta.id}"
    label 'medium'

    input:
    tuple val(meta), path(reads)
    val min_length

    output:
    tuple val(meta), path("*.trimmed.fq"), emit: reads
    tuple val(meta), path("*.trim.log"), emit: log

    script:
    def trim_bases = task.ext.trim_bases ?: 0
    """
    trim_reads.sh ${reads} ${trim_bases} ${min_length} ${meta.id}.trimmed.fq > ${meta.id}.trim.log
    """
}
