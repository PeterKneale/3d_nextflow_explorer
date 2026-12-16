include { INDEX_REFERENCE }   from './index_reference/main'
include { MAP_READS }         from './map_reads/main'
include { SORT_ALIGNMENTS }   from './sort_alignments/main'
include { ALIGNMENT_QC }      from '../alignment_qc/main'

workflow ALIGN_READS {
    take:
    ch_reads   // tuple(meta, fastq)
    reference  // FASTA

    main:
    INDEX_REFERENCE(reference)
    MAP_READS(ch_reads, INDEX_REFERENCE.out.index)
    SORT_ALIGNMENTS(MAP_READS.out.alignments)
    ALIGNMENT_QC(SORT_ALIGNMENTS.out.alignments, INDEX_REFERENCE.out.index)

    emit:
    alignments = SORT_ALIGNMENTS.out.alignments
    index      = INDEX_REFERENCE.out.index
    stats      = ALIGNMENT_QC.out.stats
    coverage   = ALIGNMENT_QC.out.coverage
}
