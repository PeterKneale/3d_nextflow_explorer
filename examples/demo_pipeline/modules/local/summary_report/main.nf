process SUMMARY_REPORT {
    label 'small'

    input:
    path matrix
    path stats

    output:
    path "report.html", emit: html

    script:
    """
    summary_report.sh '${params.report_title}' ${matrix} ${stats} > report.html
    """
}
