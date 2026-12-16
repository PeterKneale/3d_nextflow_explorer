"""Place the instance graph on an integer voxel grid: x runs with the dataflow, z across it, y up."""

from __future__ import annotations

from dataclasses import dataclass, field

from .graph import Edge, Graph, Node

PROCESS_W = 5
PROCESS_H = 4
ASSERT_H = 3
VALUE_SIZE = 2
MARGIN = 6
ROW_GAP = 6
GAP_BASE = 8  # empty voxels either side of a column's lanes
LANE_SPACING = 3
SKYWAY_LEVELS = 5
SKYWAY_SPACING = 2

Point = tuple[int, int, int]


@dataclass
class Box:
    x: int
    y: int
    z: int
    w: int
    h: int
    d: int

    def as_list(self) -> list[int]:
        return [self.x, self.y, self.z, self.w, self.h, self.d]


@dataclass
class _ScopePlan:
    layers: dict[str, int]
    n_layers: int
    column_x: list[int]  # start x of each column, local
    gap_start: list[int]  # start x of the gap before each column, and of the east gap last
    lanes: dict[tuple[str, int], tuple[int, int]] = field(default_factory=dict)  # (dst, port) -> (gap, lane)
    trunks: dict[tuple[str, int], int] = field(default_factory=dict)  # (src, port) -> skyway level
    max_child_h: int = 0


@dataclass
class Layout:
    boxes: dict[str, Box]
    in_ports: dict[str, list[Point]]
    out_ports: dict[str, list[Point]]
    paths: dict[int, list[Point]]
    towers: dict[str, Box]


class _Layouter:
    def __init__(self, graph: Graph) -> None:
        self.g = graph
        self.size: dict[str, tuple[int, int, int]] = {}
        self.local: dict[str, tuple[int, int]] = {}
        self.gates: dict[str, tuple[list[int], list[int]]] = {}
        self.plans: dict[str, _ScopePlan] = {}
        self.boxes: dict[str, Box] = {}
        self.scope_edges: dict[str, list[Edge]] = {}
        for e in graph.edges:
            self.scope_edges.setdefault(e.scope, []).append(e)

    def run(self) -> Layout:
        self._measure(self.g.root)
        self._place(self.g.root, 0, 0, 0)
        in_ports = {nid: [self._port(nid, "in", i) for i in range(len(n.inputs))] for nid, n in self.g.nodes.items()}
        out_ports = {nid: [self._port(nid, "out", i) for i in range(len(n.outputs))] for nid, n in self.g.nodes.items()}
        paths = {e.id: self._route(e, in_ports, out_ports) for e in self.g.edges}
        return Layout(self.boxes, in_ports, out_ports, paths, self._towers())

    def _measure(self, scope_id: str) -> None:
        scope = self.g.nodes[scope_id]
        for cid in scope.children:
            child = self.g.nodes[cid]
            if child.kind == "workflow":
                self._measure(cid)
            elif child.kind == "process":
                depth = max(3, 2 * max(len(child.inputs), len(_visible(child)), 1) + 1)
                self.size[cid] = (PROCESS_W, ASSERT_H if "ASSERT" in child.name.upper() else PROCESS_H, depth)
            else:
                self.size[cid] = (VALUE_SIZE, VALUE_SIZE, VALUE_SIZE)
        edges = [e for e in self.scope_edges.get(scope_id, []) if e.src != scope_id and e.dst != scope_id]
        layers = _layer(scope.children, edges, self.g.nodes)
        n_layers = max(layers.values(), default=-1) + 1
        columns: list[list[str]] = [[] for _ in range(n_layers)]
        for cid in scope.children:
            columns[layers[cid]].append(cid)
        _order(columns, self.scope_edges.get(scope_id, []), scope_id)
        plan = _ScopePlan(layers, n_layers, [], [])
        self._assign_lanes(scope_id, plan)
        x = 0
        col_depths = []
        for c, column in enumerate(columns):
            plan.gap_start.append(x)
            x += GAP_BASE + LANE_SPACING * self._lane_count(plan, c)
            plan.column_x.append(x)
            x += max((self.size[cid][0] for cid in column), default=1)
            col_depths.append(sum(self.size[cid][2] for cid in column) + ROW_GAP * max(0, len(column) - 1))
        plan.gap_start.append(x)
        x += GAP_BASE + LANE_SPACING * self._lane_count(plan, n_layers)
        inner_d = max(col_depths, default=4)
        n_gates = max(len(scope.inputs), len(scope.outputs))
        inner_d = max(inner_d, 2 * n_gates + 1, 4)
        for c, column in enumerate(columns):
            z = 1 + MARGIN + (inner_d - col_depths[c]) // 2
            for cid in column:
                self.local[cid] = (plan.column_x[c], z)
                z += self.size[cid][2] + ROW_GAP
        width = max(x + 1, 10)
        depth = inner_d + 2 * MARGIN + 2
        plan.max_child_h = max((self.size[cid][1] for cid in scope.children), default=1)
        self.size[scope_id] = (width, plan.max_child_h + 1, depth)
        self.plans[scope_id] = plan
        self.gates[scope_id] = (
            self._gate_z(scope, "in", depth),
            self._gate_z(scope, "out", depth),
        )

    def _assign_lanes(self, scope_id: str, plan: _ScopePlan) -> None:
        per_gap: dict[int, list[tuple[str, int]]] = {}
        for e in self.scope_edges.get(scope_id, []):
            gap = plan.n_layers if e.dst == scope_id else plan.layers[e.dst]
            key = (e.dst, e.dst_port)
            if key not in plan.lanes:
                lanes = per_gap.setdefault(gap, [])
                plan.lanes[key] = (gap, len(lanes))
                lanes.append(key)

    def _lane_count(self, plan: _ScopePlan, gap: int) -> int:
        return sum(1 for g, _ in plan.lanes.values() if g == gap)

    def _gate_z(self, scope: Node, side: str, depth: int) -> list[int]:
        """Put each gate level with the children it feeds or drains, kept two apart and inside the walls."""
        ports = scope.inputs if side == "in" else scope.outputs
        wanted = []
        for i in range(len(ports)):
            zs = []
            for e in self.scope_edges.get(scope.id, []):
                if side == "in" and e.src == scope.id and e.src_port == i and e.dst in self.local:
                    zs.append(self.local[e.dst][1] + self.size[e.dst][2] // 2)
                if side == "out" and e.dst == scope.id and e.dst_port == i and e.src in self.local:
                    zs.append(self.local[e.src][1] + self.size[e.src][2] // 2)
            wanted.append((sum(zs) / len(zs)) if zs else depth / 2)
        order = sorted(range(len(ports)), key=lambda i: wanted[i])
        result = [0] * len(ports)
        z = 2
        for i in order:
            z = max(z, round(wanted[i]))
            result[i] = z
            z += 2
        overflow = (z - 2) - (depth - 2)
        if overflow > 0:
            for i in order:
                result[i] -= overflow
        return [max(1, min(depth - 2, v)) for v in result]

    def _place(self, node_id: str, x: int, y: int, z: int) -> None:
        w, h, d = self.size[node_id]
        self.boxes[node_id] = Box(x, y, z, w, h, d)
        node = self.g.nodes[node_id]
        if node.kind != "workflow":
            return
        for cid in node.children:
            lx, lz = self.local[cid]
            self._place(cid, x + lx, y + 1, z + lz)

    def _port(self, node_id: str, side: str, index: int) -> Point:
        node = self.g.nodes[node_id]
        b = self.boxes[node_id]
        if node.kind == "workflow":
            zs = self.gates[node_id][0 if side == "in" else 1]
            return (b.x if side == "in" else b.x + b.w - 1, b.y + 1, b.z + zs[index])
        if side == "in":
            slots, slot = len(node.inputs), index
        else:
            visible = _visible(node)
            slots = len(visible)
            slot = visible.index(index) if index in visible else max(0, slots - 1)
        offset = (b.d - (2 * slots - 1)) // 2
        pz = b.z + max(0, offset) + 2 * slot
        return (b.x - 1, b.y + 1, pz) if side == "in" else (b.x + b.w, b.y + 1, pz)

    def _route(self, e: Edge, in_ports: dict, out_ports: dict) -> list[Point]:
        plan = self.plans[e.scope]
        scope_box = self.boxes[e.scope]
        p = in_ports[e.src][e.src_port] if e.src == e.scope else out_ports[e.src][e.src_port]
        q = out_ports[e.dst][e.dst_port] if e.dst == e.scope else in_ports[e.dst][e.dst_port]
        src_layer = -1 if e.src == e.scope else plan.layers[e.src]
        dst_layer = plan.n_layers if e.dst == e.scope else plan.layers[e.dst]
        gap, lane = plan.lanes[(e.dst, e.dst_port)]
        lane_x = scope_box.x + plan.gap_start[gap] + GAP_BASE // 2 + LANE_SPACING * lane
        if dst_layer - src_layer == 1:
            points = [p, (lane_x, p[1], p[2]), (lane_x, p[1], q[2]), (lane_x, q[1], q[2]), q]
        else:
            level = plan.trunks.setdefault((e.src, e.src_port), len(plan.trunks)) % SKYWAY_LEVELS
            sky = scope_box.y + plan.max_child_h + 3 + SKYWAY_SPACING * level
            rise_x = p[0] + 1
            points = [p, (rise_x, p[1], p[2]), (rise_x, sky, p[2]), (lane_x, sky, p[2]), (lane_x, sky, q[2]), (lane_x, q[1], q[2]), q]
        return _simplify(points)

    def _towers(self) -> dict[str, Box]:
        towers = {}
        root = self.boxes[self.g.root]
        for i, source in enumerate(self.g.config.sources):
            n = len(source.params) + len(source.process) + len(source.selectors) + sum(len(v) for v in source.scopes.values())
            towers[source.name] = Box(root.x + 4 + 10 * i, 0, root.z - 14, 5, min(30, 3 + n // 3), 5)
        return towers


def _visible(node: Node) -> list[int]:
    return [i for i, p in enumerate(node.outputs) if not p.hidden]


def _layer(children: list[str], edges: list[Edge], nodes: dict[str, Node]) -> dict[str, int]:
    """Longest path layering for calls; each value sits one column before its first consumer."""
    calls = [c for c in children if nodes[c].kind != "value"]
    preds: dict[str, set[str]] = {c: set() for c in calls}
    for e in edges:
        if e.src in preds and e.dst in preds and e.src != e.dst:
            preds[e.dst].add(e.src)
    layers: dict[str, int] = {}
    remaining = set(calls)
    while remaining:
        ready = [c for c in calls if c in remaining and preds[c].isdisjoint(remaining)]
        if not ready:  # a cycle: break it at the earliest remaining call
            ready = [next(c for c in calls if c in remaining)]
        for c in ready:
            layers[c] = max((layers[p] + 1 for p in preds[c] if p in layers), default=0)
            remaining.discard(c)
    values = [c for c in children if nodes[c].kind == "value"]
    for v in values:
        consumers = [layers[e.dst] for e in edges if e.src == v and e.dst in layers]
        layers[v] = min(consumers, default=1) - 1
    if any(layer < 0 for layer in layers.values()):
        layers = {k: v + 1 for k, v in layers.items()}
    return layers


def _order(columns: list[list[str]], all_edges: list[Edge], scope_id: str) -> None:
    """Barycentre sweeps to cut crossings; gates count as fixed positions either side."""
    def position() -> dict[str, float]:
        pos = {}
        for column in columns:
            for i, cid in enumerate(column):
                pos[cid] = (i + 0.5) / len(column)
        return pos

    for sweep in range(4):
        forward = sweep % 2 == 0
        pos = position()
        for column in columns if forward else reversed(columns):
            scores = {}
            for cid in column:
                linked = []
                for e in all_edges:
                    if forward and e.dst == cid:
                        linked.append(pos.get(e.src, 0.5) if e.src != scope_id else 0.5)
                    if not forward and e.src == cid:
                        linked.append(pos.get(e.dst, 0.5) if e.dst != scope_id else 0.5)
                scores[cid] = sum(linked) / len(linked) if linked else pos[cid]
            column.sort(key=lambda c: scores[c])
            pos = position()


def _simplify(points: list[Point]) -> list[Point]:
    out: list[Point] = []
    for p in points:
        if out and out[-1] == p:
            continue
        if len(out) >= 2 and _collinear(out[-2], out[-1], p):
            out[-1] = p
            continue
        out.append(p)
    return out


def _collinear(a: Point, b: Point, c: Point) -> bool:
    d1 = [b[i] - a[i] for i in range(3)]
    d2 = [c[i] - b[i] for i in range(3)]
    return sum(1 for v in d1 if v) == 1 and sum(1 for v in d2 if v) == 1 and all(
        (x == 0) == (y == 0) for x, y in zip(d1, d2)
    ) and all(x * y >= 0 for x, y in zip(d1, d2))


def layout(graph: Graph) -> Layout:
    return _Layouter(graph).run()
