include { PREPARE_READS }                from './subworkflows/local/prepare_reads/main'
include { ALIGN_READS }                  from './subworkflows/local/align_reads/main'
include { QUANTIFY }                     from './subworkflows/local/quantify/main'
include { CHECKSUM as CHECKSUM_READS }   from './modules/local/checksum/main'
include { CHECKSUM as CHECKSUM_MATRIX }  from './modules/local/checksum/main'
include { SUMMARY_REPORT }               from './modules/local/summary_report/main'

workflow {
    DEMO()
}

workflow DEMO {
    // One row per lane; the lanes of a sample are grouped into one read set.
    def ch_reads = channel.fromPath(params.samplesheet)
        .splitCsv(header: true)
        .map { row -> [[id: row.sample], file("${projectDir}/${row.fastq}", checkIfExists: true)] }
        .groupTuple()
    def reference = file(params.reference, checkIfExists: true)
    def annotation = file(params.annotation, checkIfExists: true)

    PREPARE_READS(ch_reads, params.min_length)
    ALIGN_READS(PREPARE_READS.out.reads, reference)
    QUANTIFY(ALIGN_READS.out.alignments, annotation)

    CHECKSUM_READS(PREPARE_READS.out.reads)
    CHECKSUM_MATRIX(QUANTIFY.out.matrix.map { matrix -> [[id: 'cohort'], matrix] })

    def ch_stats = PREPARE_READS.out.raw_stats
        .mix(PREPARE_READS.out.trimmed_stats)
        .mix(ALIGN_READS.out.stats)
        .map { _meta, stats -> stats }
        .collect()

    SUMMARY_REPORT(QUANTIFY.out.matrix, ch_stats)
}
