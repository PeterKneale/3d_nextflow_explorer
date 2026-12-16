process INDEX_REFERENCE {
    label 'small'

    input:
    path fasta

    output:
    path "reference.index.tsv", emit: index

    script:
    """
    index_reference.sh ${fasta} > reference.index.tsv
    """
}
