from pathlib import Path

from nextflow_explorer_3d.nextflow_parser import identifiers, out_refs, parse_file


def test_process_ports_from_the_demo(demo_root):
    nf = parse_file(demo_root / "subworkflows/local/prepare_reads/trim_reads/main.nf", demo_root)
    proc = nf.processes["TRIM_READS"]
    assert proc.labels == ["medium"]
    assert [(p.qualifier, p.name, p.data_type) for p in proc.inputs] == [
        ("tuple", "meta, reads", "reads"),
        ("val", "min_length", "value"),
    ]
    assert [(p.emit, p.data_type) for p in proc.outputs] == [("reads", "reads"), ("log", "log")]
    assert "trim_reads.sh" in proc.script


def test_workflow_take_emit_calls_and_aliases(demo_root):
    nf = parse_file(demo_root / "subworkflows/local/prepare_reads/main.nf", demo_root)
    assert [(i.name, i.alias) for i in nf.includes][1] == ("READ_STATS", "RAW_STATS")
    wf = nf.workflows["PREPARE_READS"]
    assert wf.takes == ["ch_reads", "min_length"]
    assert [c.alias for c in wf.calls] == ["MERGE_LANES", "RAW_STATS", "TRIM_READS", "TRIMMED_STATS"]
    assert wf.calls[2].args == ["MERGE_LANES.out.reads", "min_length"]
    assert [(e.name, e.expr) for e in wf.emits][0] == ("reads", "TRIM_READS.out.reads")


def test_entry_workflow_and_defs(demo_root):
    nf = parse_file(demo_root / "main.nf", demo_root)
    assert set(nf.workflows) == {"", "DEMO"}
    demo = nf.workflows["DEMO"]
    assert {"ch_reads", "reference", "annotation", "ch_stats"} <= set(demo.defs)
    assert demo.defs["ch_stats"].startswith("PREPARE_READS.out.raw_stats .mix(")
    assert nf.includes[3].path == "modules/local/checksum/main.nf"


def test_edge_cases(tmp_path: Path):
    (tmp_path / "mod.nf").write_text("process A { output: path 'x' }\nprocess B { output: path 'y' }\n")
    (tmp_path / "main.nf").write_text(
        """include { A; B as C } from './mod'
process P {
    container "${ workflow.containerEngine == 'singularity' ?
        'https://depot/img:1.0' :
        'quay.io/img:1.0' }"
    input:
    tuple val(meta),
        path(bam, stageAs: 'in/*')
    output:
    tuple val(meta), path("*.bam"),
        emit: bam, optional: true
    tuple val("${task.process}"), eval('tool --version'), topic: versions
    script:
    // input: not a section
    \"\"\"
    echo "output: also not a section"
    \"\"\"
}
workflow {
    A()
    C()
    P(A.out[0].combine(C.out))
}
"""
    )
    nf = parse_file(tmp_path / "main.nf", tmp_path)
    assert [(i.name, i.alias, i.path) for i in nf.includes] == [("A", "A", "mod.nf"), ("B", "C", "mod.nf")]
    p = nf.processes["P"]
    assert p.containers == ["https://depot/img:1.0", "quay.io/img:1.0"]
    assert p.inputs[0].name == "meta, bam"
    assert (p.outputs[0].emit, p.outputs[0].optional, p.outputs[0].data_type) == ("bam", True, "alignment")
    assert p.outputs[1].is_versions
    assert [c.alias for c in nf.workflows[""].calls] == ["A", "C", "P"]


def test_out_refs_and_identifiers():
    expr = "X.out.bam.join(Y.out[1]).map { m, f -> [m, f] }.combine(ref, by: 0)"
    assert out_refs(expr) == [("X", "bam", None), ("Y", None, 1)]
    assert "ref" in identifiers(expr)
    assert "by" not in identifiers(expr)
    assert "bam" not in identifiers(expr)
