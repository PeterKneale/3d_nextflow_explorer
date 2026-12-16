"""Lexical helpers for Groovy flavoured Nextflow sources. Every view keeps character offsets."""

from __future__ import annotations

import re
from dataclasses import dataclass, field

CODE, COMMENT, STRING = 0, 1, 2
_OPEN = "([{"
_CLOSE = ")]}"
_CONTINUE_AFTER = (",", "(", "[", "{", "=", "?", ":", "+", "-", "*", "&&", "||", "|", "\\")
_CONTINUE_BEFORE = (".", "?", ":", "&&", "||", "+", "|")


def classify(text: str) -> bytearray:
    """Mark every character as code, comment or string (GString interpolation counts as string)."""
    kinds = bytearray(len(text))
    stack: list[list] = []  # ["str", delim] or ["interp", depth]
    i, n = 0, len(text)
    while i < n:
        top = stack[-1] if stack else None
        if top is None or top[0] == "interp":
            kind = CODE if top is None else STRING
            if top is None and text.startswith("//", i):
                end = text.find("\n", i)
                end = n if end == -1 else end
                kinds[i:end] = bytes([COMMENT]) * (end - i)
                i = end
                continue
            if top is None and text.startswith("/*", i):
                end = text.find("*/", i + 2)
                end = n if end == -1 else end + 2
                kinds[i:end] = bytes([COMMENT]) * (end - i)
                i = end
                continue
            for delim in ('"""', "'''", '"', "'"):
                if text.startswith(delim, i):
                    kinds[i : i + len(delim)] = bytes([kind]) * len(delim)
                    stack.append(["str", delim])
                    i += len(delim)
                    break
            else:
                kinds[i] = kind
                if top is not None:
                    if text[i] == "{":
                        top[1] += 1
                    elif text[i] == "}":
                        if top[1] == 0:
                            stack.pop()
                        else:
                            top[1] -= 1
                i += 1
            continue
        delim = top[1]
        if text[i] == "\\":
            kinds[i : i + 2] = bytes([STRING]) * len(text[i : i + 2])
            i += 2
            continue
        if text.startswith(delim, i):
            stack.pop()
            closing = CODE if not stack else STRING
            kinds[i : i + len(delim)] = bytes([closing]) * len(delim)
            i += len(delim)
            continue
        if delim in ('"', '"""') and text.startswith("${", i):
            kinds[i : i + 2] = bytes([STRING, STRING])
            stack.append(["interp", 0])
            i += 2
            continue
        kinds[i] = STRING
        i += 1
    return kinds


@dataclass
class Source:
    """A source text with comments blanked (`text`) and string bodies blanked too (`code`)."""

    raw: str
    text: str = field(init=False)
    code: str = field(init=False)
    kinds: bytearray = field(init=False)
    _line_starts: list[int] = field(init=False)

    def __post_init__(self) -> None:
        self.kinds = classify(self.raw)
        text = list(self.raw)
        code = list(self.raw)
        for i, ch in enumerate(self.raw):
            if ch == "\n":
                continue
            kind = self.kinds[i]
            if kind == COMMENT:
                text[i] = code[i] = " "
            elif kind == STRING:
                code[i] = " "
        self.text = "".join(text)
        self.code = "".join(code)
        self._line_starts = [0] + [m.end() for m in re.finditer("\n", self.raw)]

    def line_of(self, offset: int) -> int:
        lo, hi = 0, len(self._line_starts) - 1
        while lo < hi:
            mid = (lo + hi + 1) // 2
            if self._line_starts[mid] <= offset:
                lo = mid
            else:
                hi = mid - 1
        return lo + 1

    def matching(self, open_index: int) -> int:
        """Index of the bracket closing the one at `open_index`, or len(code) when unbalanced."""
        depth = 0
        for i in range(open_index, len(self.code)):
            ch = self.code[i]
            if ch in _OPEN:
                depth += 1
            elif ch in _CLOSE:
                depth -= 1
                if depth == 0:
                    return i
        return len(self.code)

    def statements(self, start: int, end: int) -> list[tuple[int, int]]:
        """Split [start, end) into statements: newlines or `;` at bracket depth 0 end one."""
        spans: list[tuple[int, int]] = []
        depth = 0
        stmt_start = start
        i = start
        while i < end:
            ch = self.code[i]
            if ch in _OPEN:
                depth += 1
            elif ch in _CLOSE:
                depth = max(0, depth - 1)
            elif depth == 0 and self.kinds[i] == CODE and (ch == ";" or ch == "\n"):
                if ch == ";" or not self._continues(stmt_start, i, end):
                    if self.code[stmt_start:i].strip():
                        spans.append(_trim(self.code, stmt_start, i))
                    stmt_start = i + 1
            i += 1
        if self.code[stmt_start:end].strip():
            spans.append(_trim(self.code, stmt_start, end))
        return spans

    def _continues(self, stmt_start: int, newline: int, end: int) -> bool:
        before = self.code[stmt_start:newline].rstrip()
        if not before:
            return False
        if before.endswith(_CONTINUE_AFTER) and not before.endswith(("++", "--")):
            return True
        after = self.code[newline + 1 : end].lstrip()
        return after.startswith(_CONTINUE_BEFORE)


def _trim(code: str, start: int, end: int) -> tuple[int, int]:
    while start < end and code[start].isspace():
        start += 1
    while end > start and code[end - 1].isspace():
        end -= 1
    return start, end


def split_top_level(code: str, text: str, sep: str = ",") -> list[str]:
    """Split `text` at top level `sep` characters, using the aligned `code` view for structure."""
    parts, depth, last = [], 0, 0
    for i, ch in enumerate(code):
        if ch in _OPEN:
            depth += 1
        elif ch in _CLOSE:
            depth -= 1
        elif ch == sep and depth == 0:
            parts.append(text[last:i].strip())
            last = i + 1
    parts.append(text[last:].strip())
    return [p for p in parts if p]


def unquote(value: str) -> str:
    value = value.strip()
    for delim in ('"""', "'''", '"', "'"):
        if len(value) >= 2 * len(delim) and value.startswith(delim) and value.endswith(delim):
            return value[len(delim) : -len(delim)]
    return value
