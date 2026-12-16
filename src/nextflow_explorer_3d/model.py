"""The pipeline source model: what the parsers read from .nf and .config files."""

from __future__ import annotations

from dataclasses import dataclass, field


@dataclass
class PortElement:
    qualifier: str  # val, path, file, env, eval, stdin, stdout, each
    value: str


@dataclass
class Port:
    direction: str  # in or out
    qualifier: str  # tuple or the single element qualifier
    elements: list[PortElement]
    name: str
    raw: str
    data_type: str
    emit: str | None = None
    optional: bool = False
    topic: str | None = None

    @property
    def is_versions(self) -> bool:
        return self.topic == "versions" or (self.emit or "").startswith("versions")


@dataclass
class Process:
    name: str
    path: str
    line: int
    directives: dict[str, list[str]]
    labels: list[str]
    containers: list[str]
    inputs: list[Port]
    outputs: list[Port]
    script: str


@dataclass
class Include:
    name: str
    alias: str
    source: str
    path: str | None  # resolved, relative to the pipeline root; None for plugins and missing files


@dataclass
class Call:
    alias: str
    line: int
    args: list[str]


@dataclass
class Emit:
    name: str
    expr: str


@dataclass
class Workflow:
    name: str  # "" for the unnamed entry workflow
    path: str
    line: int
    takes: list[str]
    emits: list[Emit]
    calls: list[Call]
    defs: dict[str, str]


@dataclass
class NfFile:
    path: str
    includes: list[Include] = field(default_factory=list)
    processes: dict[str, Process] = field(default_factory=dict)
    workflows: dict[str, Workflow] = field(default_factory=dict)


@dataclass
class Setting:
    key: str
    value: str
    path: str
    line: int


@dataclass
class ProcessSelector:
    kind: str  # withName or withLabel
    pattern: str
    settings: list[Setting]
    path: str
    line: int


@dataclass
class ConfigSource:
    """The base config or one profile, with every file it pulls in through includeConfig."""

    name: str
    files: list[str] = field(default_factory=list)
    params: list[Setting] = field(default_factory=list)
    process: list[Setting] = field(default_factory=list)
    selectors: list[ProcessSelector] = field(default_factory=list)
    scopes: dict[str, list[Setting]] = field(default_factory=dict)


@dataclass
class PipelineConfig:
    base: ConfigSource
    profiles: dict[str, ConfigSource]

    @property
    def sources(self) -> list[ConfigSource]:
        return [self.base, *self.profiles.values()]
