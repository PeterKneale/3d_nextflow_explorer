include { MERGE_LANES }                from './merge_lanes/main'
include { READ_STATS as RAW_STATS }     from './read_stats/main'
include { TRIM_READS }                 from './trim_reads/main'
include { READ_STATS as TRIMMED_STATS } from './read_stats/main'

workflow PREPARE_READS {
    take:
    ch_reads    // tuple(meta, [fastq, ...])
    min_length  // shortest read kept after trimming

    main:
    MERGE_LANES(ch_reads)
    RAW_STATS(MERGE_LANES.out.reads)
    TRIM_READS(MERGE_LANES.out.reads, min_length)
    TRIMMED_STATS(TRIM_READS.out.reads)

    emit:
    reads         = TRIM_READS.out.reads
    trim_log      = TRIM_READS.out.log
    raw_stats     = RAW_STATS.out.stats
    trimmed_stats = TRIMMED_STATS.out.stats
}
