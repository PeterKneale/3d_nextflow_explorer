include { ALIGNMENT_STATS } from './alignment_stats/main'
include { COVERAGE }        from './coverage/main'

workflow ALIGNMENT_QC {
    take:
    ch_alignments  // tuple(meta, alignments)
    index          // reference index

    main:
    ALIGNMENT_STATS(ch_alignments)
    COVERAGE(ch_alignments, index)

    emit:
    stats    = ALIGNMENT_STATS.out.stats
    coverage = COVERAGE.out.coverage
}
