"""Expand a pipeline into its instance graph: nested workflow and process nodes joined port to port."""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from pathlib import Path

from .config_parser import parse_config
from .datatypes import infer_data_type
from .model import NfFile, PipelineConfig, Process, ProcessSelector, Workflow
from .nextflow_parser import identifiers, out_refs, parse_file

MAX_DEPTH = 12


@dataclass
class GraphPort:
    name: str
    data_type: str
    raw: str = ""
    hidden: bool = False


@dataclass
class Node:
    id: str
    kind: str  # workflow, process or value
    name: str
    parent: str | None
    fqn: str
    ref: str | None = None
    path: str | None = None
    line: int | None = None
    inputs: list[GraphPort] = field(default_factory=list)
    outputs: list[GraphPort] = field(default_factory=list)
    children: list[str] = field(default_factory=list)
    detail: dict = field(default_factory=dict)


@dataclass
class Edge:
    id: int
    scope: str  # the workflow whose body makes this connection
    src: str
    src_port: int
    dst: str
    dst_port: int
    expr: str
    data_type: str = "file"


@dataclass
class Graph:
    root: str
    nodes: dict[str, Node]
    edges: list[Edge]
    config: PipelineConfig
    files: dict[str, NfFile]
    warnings: list[str]


@dataclass
class _Scope:
    node: Node
    workflow: Workflow
    calls: dict[str, Node]
    values: dict[str, Node] = field(default_factory=dict)


class GraphBuilder:
    def __init__(self, root: Path) -> None:
        self.root = root.resolve()
        self.files: dict[str, NfFile] = {}
        self.nodes: dict[str, Node] = {}
        self.edges: list[Edge] = []
        self.warnings: list[str] = []
        self.config = parse_config(self.root)

    def build(self) -> Graph:
        main_rel = self._main_script()
        nf = self._file(main_rel)
        if nf is None:
            raise FileNotFoundError(f"No {main_rel} in {self.root}")
        entry = nf.workflows.get("") or next(iter(nf.workflows.values()), None)
        if entry is None:
            raise ValueError(f"{main_rel} defines no workflow")
        root_wf, root_file, root_name, prefix = entry, nf, entry.name or "main", []
        if entry.name == "" and len(entry.calls) == 1:
            target = self._resolve(nf, entry.calls[0].alias)
            if target and isinstance(target[0], Workflow):
                root_wf, root_file = target
                root_name = entry.calls[0].alias
                prefix = [root_name]
        root = Node(root_name, "workflow", root_name, None, root_name, root_wf.name, root_wf.path, root_wf.line)
        root.inputs = [GraphPort(t, "file") for t in root_wf.takes]
        root.outputs = [GraphPort(e.name, "file", e.expr) for e in root_wf.emits]
        self.nodes[root.id] = root
        self._expand(root, root_wf, root_file, prefix, [(root_wf.path, root_wf.name)])
        self._prune_values()
        self._propagate_types()
        self._attach_config()
        return Graph(root.id, self.nodes, self.edges, self.config, self.files, self.warnings)

    def _main_script(self) -> str:
        for setting in self.config.base.scopes.get("manifest", []):
            if setting.key == "mainScript":
                return setting.value.strip("'\"")
        return "main.nf"

    def _file(self, rel: str | None) -> NfFile | None:
        if rel is None:
            return None
        if rel not in self.files:
            path = self.root / rel
            if not path.is_file():
                return None
            self.files[rel] = parse_file(path, self.root)
        return self.files[rel]

    def _resolve(self, nf: NfFile, alias: str) -> tuple[Process | Workflow, NfFile] | None:
        if alias in nf.workflows:
            return nf.workflows[alias], nf
        if alias in nf.processes:
            return nf.processes[alias], nf
        for inc in nf.includes:
            if inc.alias != alias:
                continue
            target = self._file(inc.path)
            if target is None:
                return None
            found = target.processes.get(inc.name) or target.workflows.get(inc.name)
            return (found, target) if found else None
        return None

    def _expand(self, node: Node, wf: Workflow, nf: NfFile, prefix: list[str], stack: list[tuple[str, str]]) -> None:
        scope = _Scope(node, wf, {})
        for call in wf.calls:
            target = self._resolve(nf, call.alias)
            if target is None:
                continue
            definition, def_file = target
            fqn = ":".join([*prefix, call.alias])
            child = Node(
                id=f"{node.id}/{call.alias}",
                kind="process" if isinstance(definition, Process) else "workflow",
                name=call.alias,
                parent=node.id,
                fqn=fqn,
                ref=definition.name,
                path=definition.path,
                line=definition.line,
                detail={"call_line": call.line, "call_path": wf.path, "args": call.args},
            )
            if isinstance(definition, Process):
                child.inputs = [GraphPort(p.name, p.data_type, p.raw) for p in definition.inputs]
                child.outputs = [GraphPort(p.name, p.data_type, p.raw, p.is_versions) for p in definition.outputs]
            else:
                child.inputs = [GraphPort(t, "file") for t in definition.takes]
                child.outputs = [GraphPort(e.name, "file", e.expr) for e in definition.emits]
            self.nodes[child.id] = child
            node.children.append(child.id)
            scope.calls[call.alias] = child
            if isinstance(definition, Workflow):
                key = (definition.path, definition.name)
                if key in stack or len(stack) >= MAX_DEPTH:
                    self.warnings.append(f"Not expanding {fqn}: recursive or too deep")
                else:
                    self._expand(child, definition, def_file, [*prefix, call.alias], [*stack, key])
        for call in wf.calls:
            child = scope.calls.get(call.alias)
            if child is None:
                continue
            for i, arg in enumerate(call.args):
                for src, port in self._refs(arg, scope, set()):
                    self._connect(scope, src, port, child.id, i, arg)
        for j, emit in enumerate(wf.emits):
            for src, port in self._refs(emit.expr, scope, set()):
                self._connect(scope, src, port, node.id, j, emit.expr)

    def _connect(self, scope: _Scope, src: str, src_port: int, dst: str, dst_port: int, expr: str) -> None:
        for e in self.edges:
            if (e.scope, e.src, e.src_port, e.dst, e.dst_port) == (scope.node.id, src, src_port, dst, dst_port):
                return
        source = self.nodes[src]
        ports = source.inputs if src == scope.node.id else source.outputs
        data_type = ports[src_port].data_type if 0 <= src_port < len(ports) else "file"
        self.edges.append(Edge(len(self.edges), scope.node.id, src, src_port, dst, dst_port, expr, data_type))

    def _refs(self, expr: str, scope: _Scope, visited: set[str], top: bool = True) -> list[tuple[str, int]]:
        found: list[tuple[str, int]] = []
        for alias, name, index in out_refs(expr):
            child = scope.calls.get(alias)
            if child is None:
                continue
            port = 0
            if name is not None:
                names = [p.name for p in child.outputs]
                port = names.index(name) if name in names else -1
            elif index is not None:
                port = index
            if port < 0:
                self.warnings.append(f"{scope.node.fqn}: {alias}.out.{name} matches no output")
                continue
            found.append((child.id, port))
        takes = scope.workflow.takes
        for ident in identifiers(expr):
            if ident in takes:
                found.append((scope.node.id, takes.index(ident)))
            elif ident in scope.workflow.defs and ident not in visited:
                inner = self._refs(scope.workflow.defs[ident], scope, visited | {ident}, top=False)
                if all(self.nodes[src].kind == "value" for src, _ in inner):
                    inner = [(self._value(scope, ident, scope.workflow.defs[ident]).id, 0)]
                found.extend(inner)
        if top and not found:
            for m in re.finditer(r"(?<![\w.])params\.(\w+)", expr):
                found.append((self._value(scope, f"params.{m.group(1)}", f"params.{m.group(1)}").id, 0))
        return list(dict.fromkeys(found))

    def _value(self, scope: _Scope, name: str, expr: str) -> Node:
        if name in scope.values:
            return scope.values[name]
        if re.search(r"\b[Cc]hannel\s*\.", expr):
            kind = "channel"
        elif re.search(r"\bfiles?\s*\(", expr):
            kind = "file"
        elif expr.startswith("params."):
            kind = "param"
        else:
            kind = "value"
        node = Node(
            id=f"{scope.node.id}/def:{name}",
            kind="value",
            name=name,
            parent=scope.node.id,
            fqn=f"{scope.node.fqn}:{name}",
            path=scope.workflow.path,
            outputs=[GraphPort(name, infer_data_type([name, expr]), expr)],
            detail={"expr": expr, "value_kind": kind},
        )
        self.nodes[node.id] = node
        scope.node.children.append(node.id)
        scope.values[name] = node
        return node

    def _prune_values(self) -> None:
        used = {e.src for e in self.edges}
        for node in [n for n in self.nodes.values() if n.kind == "value" and n.id not in used]:
            del self.nodes[node.id]
            self.nodes[node.parent].children.remove(node.id)

    def _propagate_types(self) -> None:
        for _ in range(MAX_DEPTH):
            changed = False
            for edge in self.edges:
                src = self.nodes[edge.src]
                if src.kind != "workflow":
                    continue
                if edge.scope == src.id:  # leaves a take gate: typed by what feeds that input
                    feeding = [e for e in self.edges if e.dst == src.id and e.dst_port == edge.src_port and e.scope != src.id]
                    ports = src.inputs
                else:  # leaves an emit gate: typed by what feeds that emit
                    feeding = [e for e in self.edges if e.dst == src.id and e.dst_port == edge.src_port and e.scope == src.id]
                    ports = src.outputs
                types = [e.data_type for e in feeding if e.data_type != "file"]
                if types and edge.data_type != types[0]:
                    edge.data_type = types[0]
                    if 0 <= edge.src_port < len(ports):
                        ports[edge.src_port].data_type = types[0]
                    changed = True
            if not changed:
                break

    def _attach_config(self) -> None:
        for node in self.nodes.values():
            if node.kind != "process":
                continue
            definition = self._definition(node)
            labels = definition.labels if definition else []
            names = {node.name, node.fqn, node.ref or node.name}
            matches = []
            for source in self.config.sources:
                if source.process:
                    matches.append(_match_json(source.name, "process", "", source.process, None))
                for kind in ("withLabel", "withName"):
                    for sel in source.selectors:
                        if sel.kind == kind and selector_matches(sel, names, labels):
                            matches.append(_match_json(source.name, kind, sel.pattern, sel.settings, sel))
            node.detail["config"] = matches

    def _definition(self, node: Node) -> Process | None:
        nf = self.files.get(node.path or "")
        return nf.processes.get(node.ref or "") if nf else None


def selector_matches(sel: ProcessSelector, names: set[str], labels: list[str]) -> bool:
    pattern = sel.pattern
    negate = pattern.startswith("!")
    try:
        regex = re.compile(pattern.lstrip("!"))
    except re.error:
        return False
    targets = names if sel.kind == "withName" else labels
    return any(regex.fullmatch(t) for t in targets) != negate


def _match_json(source: str, kind: str, pattern: str, settings, sel: ProcessSelector | None) -> dict:
    return {
        "source": source,
        "kind": kind,
        "pattern": pattern,
        "path": sel.path if sel else (settings[0].path if settings else None),
        "line": sel.line if sel else (settings[0].line if settings else None),
        "settings": [{"key": s.key, "value": s.value, "path": s.path, "line": s.line} for s in settings],
    }


def build_graph(root: Path) -> Graph:
    return GraphBuilder(root).build()
