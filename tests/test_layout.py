from itertools import combinations

import pytest

from nextflow_explorer_3d.graph import build_graph
from nextflow_explorer_3d.layout import layout

from .conftest import ALIGNMENT, DEMO

PIPELINES = [DEMO] + ([ALIGNMENT] if (ALIGNMENT / "main.nf").is_file() else [])


@pytest.fixture(scope="module", params=PIPELINES, ids=lambda p: p.name)
def placed(request):
    g = build_graph(request.param)
    return g, layout(g)


def _overlap(a, b):
    return a.x < b.x + b.w and b.x < a.x + a.w and a.z < b.z + b.d and b.z < a.z + a.d


def test_siblings_never_overlap(placed):
    g, lay = placed
    for node in g.nodes.values():
        kids = [lay.boxes[c] for c in node.children]
        assert not [1 for a, b in combinations(kids, 2) if _overlap(a, b)], node.fqn


def test_children_sit_inside_their_workflow_walls(placed):
    g, lay = placed
    for node in g.nodes.values():
        if node.parent is None:
            continue
        b, p = lay.boxes[node.id], lay.boxes[node.parent]
        assert p.x < b.x and b.x + b.w < p.x + p.w and p.z < b.z and b.z + b.d < p.z + p.d, node.fqn
        assert b.y == p.y + 1


def test_pipes_are_axis_aligned_and_join_the_right_ports(placed):
    g, lay = placed
    for e in g.edges:
        path = lay.paths[e.id]
        for a, b in zip(path, path[1:]):
            assert sum(1 for i in range(3) if a[i] != b[i]) == 1, (e, path)
        start = lay.in_ports[e.src][e.src_port] if e.src == e.scope else lay.out_ports[e.src][e.src_port]
        end = lay.out_ports[e.dst][e.dst_port] if e.dst == e.scope else lay.in_ports[e.dst][e.dst_port]
        assert (path[0], path[-1]) == (start, end)
