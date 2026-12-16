from collections import Counter

from nextflow_explorer_3d.graph import selector_matches
from nextflow_explorer_3d.model import ProcessSelector


def _edge(g, src, src_port, dst, dst_port):
    return any((e.src, e.src_port, e.dst, e.dst_port) == (src, src_port, dst, dst_port) for e in g.edges)


def test_nested_hierarchy_and_fqns(demo_graph):
    g = demo_graph
    assert g.root == "DEMO"
    kinds = Counter(n.kind for n in g.nodes.values())
    assert (kinds["process"], kinds["workflow"]) == (15, 5)
    assert g.nodes["DEMO/ALIGN_READS/ALIGNMENT_QC/COVERAGE"].fqn == "DEMO:ALIGN_READS:ALIGNMENT_QC:COVERAGE"
    assert g.nodes["DEMO/CHECKSUM_MATRIX"].ref == "CHECKSUM"
    assert g.warnings == []


def test_edges_through_gates(demo_graph):
    g = demo_graph
    assert _edge(g, "DEMO/PREPARE_READS", 0, "DEMO/PREPARE_READS/MERGE_LANES", 0)  # take gate inward
    assert _edge(g, "DEMO/PREPARE_READS/TRIM_READS", 0, "DEMO/PREPARE_READS", 0)  # to emit gate
    assert _edge(g, "DEMO/PREPARE_READS", 0, "DEMO/ALIGN_READS", 0)  # emit to the next workflow's take
    assert _edge(g, "DEMO/ALIGN_READS/INDEX_REFERENCE", 0, "DEMO/ALIGN_READS/ALIGNMENT_QC", 1)


def test_values_and_defs(demo_graph):
    g = demo_graph
    values = {n.name: n.detail["value_kind"] for n in g.nodes.values() if n.kind == "value"}
    assert values == {"ch_reads": "channel", "params.min_length": "param", "reference": "file", "annotation": "file"}
    report = "DEMO/SUMMARY_REPORT"
    sources = {e.src for e in g.edges if e.dst == report and e.dst_port == 1}
    assert sources == {"DEMO/PREPARE_READS", "DEMO/ALIGN_READS"}  # ch_stats resolved through the def


def test_data_types_propagate_through_gates(demo_graph):
    g = demo_graph
    edge = next(e for e in g.edges if e.src == "DEMO/PREPARE_READS" and e.dst == "DEMO/ALIGN_READS")
    assert edge.data_type == "reads"


def test_config_attached_per_instance(demo_graph):
    g = demo_graph

    def matched(node_id):
        return {(m["source"], m["kind"], m["pattern"]) for m in g.nodes[node_id].detail["config"] if m["kind"] != "process"}

    assert ("base", "withName", "DEMO:PREPARE_READS:TRIMMED_STATS") in matched("DEMO/PREPARE_READS/TRIMMED_STATS")
    assert ("base", "withName", "DEMO:PREPARE_READS:TRIMMED_STATS") not in matched("DEMO/PREPARE_READS/RAW_STATS")
    assert ("base", "withName", "CHECKSUM_.*") in matched("DEMO/CHECKSUM_READS")
    assert {("base", "withLabel", "large"), ("hpc", "withLabel", "large"), ("hpc", "withName", "MAP_READS")} <= matched(
        "DEMO/ALIGN_READS/MAP_READS"
    )
    assert ("outputs", "withName", "MERGE_COUNTS|SUMMARY_REPORT") in matched("DEMO/SUMMARY_REPORT")


def test_selector_matches_base_name_alias_fqn_and_negation():
    names = {"READ_STATS", "RAW_STATS", "DEMO:PREPARE_READS:RAW_STATS"}
    sel = lambda kind, pattern: ProcessSelector(kind, pattern, [], "x", 1)  # noqa: E731
    assert selector_matches(sel("withName", "READ_STATS"), names, [])
    assert selector_matches(sel("withName", ".*:PREPARE_READS:.*"), names, [])
    assert not selector_matches(sel("withName", "STATS"), names, [])
    assert selector_matches(sel("withName", "!TRIM.*"), names, [])
    assert selector_matches(sel("withLabel", "sm.*"), names, ["small"])
