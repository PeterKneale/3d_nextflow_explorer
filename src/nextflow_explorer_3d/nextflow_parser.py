"""Parse DSL2 .nf files into the source model: includes, processes and workflows."""

from __future__ import annotations

import re
from pathlib import Path

from .datatypes import infer_data_type
from .groovy import Source, split_top_level, unquote
from .model import Call, Emit, Include, NfFile, Port, PortElement, Process, Workflow

_INCLUDE = re.compile(r"\binclude\s*\{([^}]*)\}\s*from\s*(['\"])(.+?)\2")
_BLOCK = re.compile(r"(?m)^[ \t]*(process|workflow)\b[ \t]*(\w*)[ \t]*\{")
_PROCESS_SECTIONS = ("input", "output", "when", "script", "shell", "exec", "stub")
_WORKFLOW_SECTIONS = ("take", "main", "emit", "publish")
_ASSIGN = re.compile(r"^(?:def\s+)?([A-Za-z_]\w*)\s*=(?!=)\s*(.*)$", re.S)
_CALL = re.compile(r"(?<![\w.])([A-Za-z_]\w*)\s*\(")
_OUT_REF = re.compile(r"\b([A-Za-z_]\w*)\.out\b(?:\s*\.\s*(\w+)|\s*\[\s*(\d+)\s*\])?")
_KEYWORDS = {"if", "for", "while", "switch", "catch", "return", "def", "new", "else"}


def parse_file(path: Path, root: Path) -> NfFile:
    src = Source(path.read_text(encoding="utf-8"))
    rel = path.relative_to(root).as_posix()
    nf = NfFile(path=rel)
    for m in _INCLUDE.finditer(src.text):
        resolved = _resolve_include(path.parent, m.group(3), root)
        for entry in re.split(r"[;\n]", m.group(1)):
            entry = entry.strip()
            if not entry:
                continue
            parts = re.split(r"\s+as\s+", entry)
            name = parts[0].strip()
            nf.includes.append(Include(name, parts[-1].strip(), m.group(3), resolved))
    callables = {inc.alias for inc in nf.includes}
    blocks = [m for m in _BLOCK.finditer(src.code) if _depth_at(src.code, m.start()) == 0]
    callables |= {m.group(2) for m in blocks if m.group(2)}
    for m in blocks:
        open_idx = m.end() - 1
        close_idx = src.matching(open_idx)
        line = src.line_of(m.start())
        if m.group(1) == "process":
            nf.processes[m.group(2)] = _parse_process(src, m.group(2), rel, line, open_idx + 1, close_idx)
        else:
            nf.workflows[m.group(2)] = _parse_workflow(src, m.group(2), rel, line, open_idx + 1, close_idx, callables)
    return nf


def _resolve_include(base: Path, source: str, root: Path) -> str | None:
    if not source.startswith((".", "/")):
        return None
    target = (base / source).resolve()
    for candidate in (target, target.with_name(target.name + ".nf"), target / "main.nf"):
        if candidate.is_file():
            try:
                return candidate.relative_to(root.resolve()).as_posix()
            except ValueError:
                return None
    return None


def _depth_at(code: str, offset: int) -> int:
    depth = 0
    for ch in code[:offset]:
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
    return depth


def _sections(src: Source, start: int, end: int, names: tuple[str, ...]) -> dict[str, tuple[int, int]]:
    """Map each section label in a block body to its [start, end) span; text before any is '_head'."""
    pattern = re.compile(r"(?m)^[ \t]*(" + "|".join(names) + r")[ \t]*:(?!:)")
    base_depth = _depth_at(src.code, start)
    marks = []
    for m in pattern.finditer(src.code, start, end):
        if _depth_at(src.code, m.start()) == base_depth:
            marks.append((m.group(1), m.start(), m.end()))
    spans = {"_head": (start, marks[0][1] if marks else end)}
    for i, (name, _, body_start) in enumerate(marks):
        body_end = marks[i + 1][1] if i + 1 < len(marks) else end
        spans[name] = (body_start, body_end)
    return spans


def _parse_process(src: Source, name: str, rel: str, line: int, start: int, end: int) -> Process:
    sections = _sections(src, start, end, _PROCESS_SECTIONS)
    directives: dict[str, list[str]] = {}
    for s, e in src.statements(*sections["_head"]):
        m = re.match(r"(\w+)\s*(.*)", src.text[s:e], re.S)
        if m:
            directives.setdefault(m.group(1), []).append(m.group(2).strip())
    labels = [unquote(v) for v in directives.get("label", [])]
    containers: list[str] = []
    for value in directives.get("container", []):
        images = re.findall(r"'([^'\s$]+)'|\"([^\"\s$]+)\"", value)
        found = [a or b for a, b in images if "/" in (a or b) or ":" in (a or b)]
        containers.extend(found or [unquote(value)])
    inputs = [_parse_port(src, s, e, "in", i) for i, (s, e) in enumerate(src.statements(*sections.get("input", (0, 0))))]
    outputs = [_parse_port(src, s, e, "out", i) for i, (s, e) in enumerate(src.statements(*sections.get("output", (0, 0))))]
    body = sections.get("script") or sections.get("shell") or sections.get("exec") or (0, 0)
    return Process(name, rel, line, directives, labels, containers, inputs, outputs, src.text[body[0] : body[1]].strip())


def _parse_port(src: Source, start: int, end: int, direction: str, index: int) -> Port:
    raw = src.text[start:end]
    parts = split_top_level(src.code[start:end], raw)
    qualifier_match = re.match(r"(\w+)\s*(.*)", parts[0], re.S)
    qualifier = qualifier_match.group(1) if qualifier_match else parts[0]
    options: dict[str, str] = {}
    element_texts: list[str] = []
    for i, part in enumerate(parts):
        option = re.match(r"^(\w+)\s*:\s*(.*)$", part, re.S)
        if i > 0 and option:
            options[option.group(1)] = unquote(option.group(2))
        elif i == 0 and qualifier == "tuple":
            element_texts.append(qualifier_match.group(2) if qualifier_match else "")
        else:
            element_texts.append(part)
    elements = [_parse_element(t) for t in element_texts if t.strip()]
    if direction == "out":
        name = options.get("emit") or f"out{index}"
    else:
        name = ", ".join(_identifier(e.value) for e in elements) or qualifier
    values = [e.value for e in elements if e.qualifier in ("path", "file")] + [name]
    data_type = "versions" if options.get("topic") == "versions" else infer_data_type(values, elements)
    return Port(
        direction=direction,
        qualifier=qualifier,
        elements=elements,
        name=name,
        raw=" ".join(raw.split()),
        data_type=data_type,
        emit=options.get("emit"),
        optional=options.get("optional", "false").strip() == "true",
        topic=options.get("topic"),
    )


def _parse_element(text: str) -> PortElement:
    m = re.match(r"^(\w+)\s*\((.*)\)\s*$", text, re.S) or re.match(r"^(\w+)\s+(.*)$", text, re.S)
    if not m:
        return PortElement(text.strip(), "")
    inner = Source(m.group(2))
    first = split_top_level(inner.code, inner.raw)
    return PortElement(m.group(1), first[0] if first else "")


def _identifier(value: str) -> str:
    return unquote(value).strip()


def _parse_workflow(
    src: Source, name: str, rel: str, line: int, start: int, end: int, callables: set[str]
) -> Workflow:
    sections = _sections(src, start, end, _WORKFLOW_SECTIONS)
    takes = [src.text[s:e].strip() for s, e in src.statements(*sections.get("take", (0, 0)))]
    main_span = sections.get("main", sections["_head"] if "take" not in sections else (0, 0))
    defs: dict[str, str] = {}
    calls: list[Call] = []
    seen: set[str] = set()
    for s, e in src.statements(*main_span):
        text = src.text[s:e]
        assign = _ASSIGN.match(text)
        if assign and assign.group(1) not in _KEYWORDS:
            defs[assign.group(1)] = " ".join(assign.group(2).split())
        for m in _CALL.finditer(src.code, s, e):
            alias = m.group(1)
            if alias not in callables or alias in seen:
                continue
            seen.add(alias)
            open_idx = m.end() - 1
            close_idx = src.matching(open_idx)
            args = split_top_level(src.code[open_idx + 1 : close_idx], src.text[open_idx + 1 : close_idx])
            calls.append(Call(alias, src.line_of(m.start()), [" ".join(a.split()) for a in args]))
    emits: list[Emit] = []
    for s, e in src.statements(*sections.get("emit", (0, 0))):
        text = " ".join(src.text[s:e].split())
        assign = re.match(r"^([A-Za-z_]\w*)\s*=(?!=)\s*(.*)$", text)
        if assign:
            emits.append(Emit(assign.group(1), assign.group(2)))
        else:
            ref = _OUT_REF.search(text)
            emits.append(Emit(ref.group(2) if ref and ref.group(2) else text, text))
    return Workflow(name, rel, line, takes, emits, calls, defs)


def out_refs(expr: str) -> list[tuple[str, str | None, int | None]]:
    """Every `X.out.name` or `X.out[i]` reference in an expression, as (X, name, index)."""
    code = Source(expr).code
    return [
        (m.group(1), m.group(2), int(m.group(3)) if m.group(3) else None)
        for m in _OUT_REF.finditer(code)
    ]


def identifiers(expr: str) -> list[str]:
    """Bare identifiers in an expression outside strings, skipping members and named arguments."""
    code = Source(expr).code
    return [m.group(1) for m in re.finditer(r"(?<![\w.$])([A-Za-z_]\w*)\b(?!\s*:(?!:))", code)]
