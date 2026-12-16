include { COUNT_FEATURES }   from './count_features/main'
include { NORMALISE_COUNTS } from './normalise_counts/main'
include { MERGE_COUNTS }     from './merge_counts/main'

workflow QUANTIFY {
    take:
    ch_alignments  // tuple(meta, alignments)
    annotation     // GTF

    main:
    COUNT_FEATURES(ch_alignments, annotation)
    NORMALISE_COUNTS(COUNT_FEATURES.out.counts)
    MERGE_COUNTS(NORMALISE_COUNTS.out.counts.map { _meta, counts -> counts }.collect())

    emit:
    counts = NORMALISE_COUNTS.out.counts
    matrix = MERGE_COUNTS.out.matrix
}
