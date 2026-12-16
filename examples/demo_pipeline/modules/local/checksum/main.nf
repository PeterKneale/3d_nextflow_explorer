process CHECKSUM {
    tag "${meta.id}"
    label 'small'

    input:
    tuple val(meta), path(files)

    output:
    tuple val(meta), path("*.checksums.tsv"), emit: checksums

    script:
    def prefix = task.ext.prefix ?: "${meta.id}"
    """
    checksum.sh ${files} > ${prefix}.checksums.tsv
    """
}
