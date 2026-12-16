"""Parse nextflow.config and its includeConfig files into a base config and one source per profile."""

from __future__ import annotations

import re
from pathlib import Path

from .groovy import Source, unquote
from .model import ConfigSource, PipelineConfig, ProcessSelector, Setting

_KEY = re.compile(r"""([A-Za-z_][\w.\-]*|'[^']*'|"[^"]*")\s*""")
_SELECTOR = re.compile(r"""(withName|withLabel)\s*:\s*('[^']*'|"[^"]*"|[^\s{]+)\s*\{""")
_INCLUDE = re.compile(r"""includeConfig\s+(['"])(.+?)\1""")


def parse_config(root: Path) -> PipelineConfig:
    config = PipelineConfig(base=ConfigSource("base"), profiles={})
    main = root / "nextflow.config"
    if main.is_file():
        _load(main, root, config, config.base, [], set())
    return config


def _load(path: Path, root: Path, config: PipelineConfig, source: ConfigSource, scope: list[str], seen: set[Path]) -> None:
    if path in seen or not path.is_file():
        return
    seen = seen | {path}
    rel = _rel(path, root)
    if rel not in source.files:
        source.files.append(rel)
    src = Source(path.read_text(encoding="utf-8"))
    _block(src, 0, len(src.code), path, root, config, source, scope, seen)


def _block(
    src: Source,
    start: int,
    end: int,
    path: Path,
    root: Path,
    config: PipelineConfig,
    source: ConfigSource,
    scope: list[str],
    seen: set[Path],
    selector: ProcessSelector | None = None,
) -> None:
    rel = _rel(path, root)
    i = start
    code = src.code
    while i < end:
        if code[i].isspace() or code[i] == ";":
            i += 1
            continue
        include = _INCLUDE.match(src.text, i)
        if include and include.end() <= end:
            target = (path.parent / include.group(2)).resolve()
            _load(target, root, config, source, scope, seen)
            i = include.end()
            continue
        sel = _SELECTOR.match(src.text, i)
        if sel and sel.end() <= end:
            close = src.matching(sel.end() - 1)
            new = ProcessSelector(sel.group(1), unquote(sel.group(2)), [], rel, src.line_of(i))
            source.selectors.append(new)
            _block(src, sel.end(), close, path, root, config, source, scope, seen, new)
            i = close + 1
            continue
        key = _KEY.match(src.text, i)
        if not key or key.end() > end:
            i = _end_of_line(code, i, end)
            continue
        name = unquote(src.text[key.start() : key.end()].strip())
        j = key.end()
        if j < end and code[j] == "{":
            close = src.matching(j)
            if scope == ["profiles"]:
                profile = config.profiles.setdefault(name, ConfigSource(name))
                if _rel(path, root) not in profile.files:
                    profile.files.append(_rel(path, root))
                _block(src, j + 1, close, path, root, config, profile, [], seen)
            else:
                _block(src, j + 1, close, path, root, config, source, [*scope, *name.split(".")], seen, selector)
            i = close + 1
            continue
        if j < end and code[j] == "=" and code[j : j + 2] != "==":
            value_end = _value_end(src, j + 1, end)
            value = " ".join(src.text[j + 1 : value_end].split())
            setting = Setting(".".join([*scope, name]), value, rel, src.line_of(i))
            _store(source, setting, selector)
            i = value_end
            continue
        i = _end_of_line(code, i, end)


def _store(source: ConfigSource, setting: Setting, selector: ProcessSelector | None) -> None:
    head, _, rest = setting.key.partition(".")
    if selector is not None:
        key = setting.key.removeprefix("process.")
        selector.settings.append(Setting(key, setting.value, setting.path, setting.line))
    elif head == "params":
        source.params.append(Setting(rest, setting.value, setting.path, setting.line))
    elif head == "process":
        source.process.append(Setting(rest, setting.value, setting.path, setting.line))
    else:
        scope_name = head if rest else "(top level)"
        key = rest or head
        source.scopes.setdefault(scope_name, []).append(Setting(key, setting.value, setting.path, setting.line))


def _value_end(src: Source, start: int, end: int) -> int:
    spans = src.statements(start, end)
    return spans[0][1] if spans else start


def _end_of_line(code: str, i: int, end: int) -> int:
    nl = code.find("\n", i, end)
    return end if nl == -1 else nl + 1


def _rel(path: Path, root: Path) -> str:
    try:
        return path.resolve().relative_to(root.resolve()).as_posix()
    except ValueError:
        return path.as_posix()

