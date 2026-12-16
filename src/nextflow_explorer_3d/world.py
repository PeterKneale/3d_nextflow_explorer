"""Serialise the graph, its layout and the config into the world.json the viewer reads."""

from __future__ import annotations

from dataclasses import asdict
from datetime import datetime, timezone
from pathlib import Path

from . import __version__
from .graph import Graph, build_graph
from .layout import Layout, layout

SCRIPT_PREVIEW = 4000


def build_world(root: Path) -> dict:
    graph = build_graph(root)
    return world_json(root, graph, layout(graph))


def world_json(root: Path, graph: Graph, lay: Layout) -> dict:
    nodes = []
    for node in graph.nodes.values():
        detail = dict(node.detail)
        if node.kind == "process":
            definition = graph.files[node.path].processes[node.ref]
            detail.update(
                labels=definition.labels,
                containers=definition.containers,
                directives={k: v for k, v in definition.directives.items() if k not in ("label", "container")},
                script=definition.script[:SCRIPT_PREVIEW],
                ports_raw={"in": [p.raw for p in definition.inputs], "out": [p.raw for p in definition.outputs]},
            )
        nodes.append(
            {
                "id": node.id,
                "kind": node.kind,
                "name": node.name,
                "fqn": node.fqn,
                "parent": node.parent,
                "ref": node.ref,
                "path": node.path,
                "line": node.line,
                "box": lay.boxes[node.id].as_list(),
                "inputs": [_port(p, lay.in_ports[node.id][i]) for i, p in enumerate(node.inputs)],
                "outputs": [_port(p, lay.out_ports[node.id][i]) for i, p in enumerate(node.outputs)],
                "children": node.children,
                "detail": detail,
            }
        )
    edges = [{**asdict(e), "path": [list(p) for p in lay.paths[e.id]]} for e in graph.edges]
    sources = []
    for source in graph.config.sources:
        sources.append(
            {
                "name": source.name,
                "files": source.files,
                "params": [asdict(s) for s in source.params],
                "process": [asdict(s) for s in source.process],
                "selectors": [asdict(s) for s in source.selectors],
                "scopes": {k: [asdict(s) for s in v] for k, v in source.scopes.items()},
                "tower": lay.towers[source.name].as_list(),
            }
        )
    return {
        "meta": {
            "name": root.resolve().name,
            "root": graph.root,
            "generated": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "version": __version__,
        },
        "nodes": nodes,
        "edges": edges,
        "config": sources,
        "warnings": graph.warnings,
    }


def _port(port, pos) -> dict:
    return {"name": port.name, "data_type": port.data_type, "raw": port.raw, "hidden": port.hidden, "pos": list(pos)}
