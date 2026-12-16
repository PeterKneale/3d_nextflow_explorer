process MERGE_COUNTS {
    label 'small'

    input:
    path counts

    output:
    path "count_matrix.tsv", emit: matrix

    script:
    """
    merge_counts.sh ${counts} > count_matrix.tsv
    """
}
