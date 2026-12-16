"""Read ruled BOQ tables from native PDFs by their drawn cell borders.

Railway LOA tables centre the serial number and amounts vertically, so plain text
order cannot tell which item a wrapped description line belongs to. The borders can.
"""

import html
import re
import subprocess
from dataclasses import dataclass, field
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import NamedTuple

RULE_THICKNESS = 1.5
MIN_RULE_LENGTH = 6.0
TOLERANCE = 1.5
NON_ITEM = "-"


class Word(NamedTuple):
    x: float
    y: float
    left: float
    text: str


class VerticalRule(NamedTuple):
    x: float
    top: float
    bottom: float


class HorizontalRule(NamedTuple):
    y: float
    left: float
    right: float


@dataclass
class TableRow:
    """One contractual row, joined across page breaks."""

    page: int
    serial: str
    numbers: set[Decimal]
    unit: str | None
    cells: list[str] = field(default_factory=list)
    description_lines: list[str] = field(default_factory=list)
    page_end: int = 0

    @property
    def source_text(self) -> str:
        return "\n".join([" | ".join(self.cells), *self.description_lines])


@dataclass
class _Columns:
    edges: list[float]
    description: int
    unit: int | None


def join_wrapped_lines(lines: list[str]) -> str:
    """Undo visual wrapping, without adding a space inside hyphen/slash-broken tokens."""
    result = ""
    for line in lines:
        if not result:
            result = line
        elif re.search(r"\w[-/]$", result) or re.match(r"/\w", line):
            result += line
        else:
            result += f" {line}"
    return re.sub(r"\s+", " ", result).strip()


def read_table_rows(path: Path, first_page: int, last_page: int) -> list[TableRow]:
    rows: list[TableRow] = []
    columns: _Columns | None = None
    pages = _page_words(path, first_page, last_page)
    for page_number, words in enumerate(pages, first_page):
        vertical, horizontal = _page_rules(path, page_number)
        columns = _read_page(page_number, words, vertical, horizontal, columns, rows)
    return [row for row in rows if row.serial and row.serial != NON_ITEM]


def _run(command: list[str]) -> str:
    return subprocess.run(command, check=True, capture_output=True, text=True).stdout


def _page_words(path: Path, first_page: int, last_page: int) -> list[list[Word]]:
    output = _run(
        ["pdftotext", "-bbox", "-f", str(first_page), "-l", str(last_page), str(path), "-"]
    )
    pages = []
    for page in re.split(r"<page\b", output)[1:]:
        words = []
        for left, top, right, bottom, text in re.findall(
            r'<word xMin="([\d.-]+)" yMin="([\d.-]+)" xMax="([\d.-]+)" yMax="([\d.-]+)">'
            r"(.*?)</word>",
            page,
        ):
            words.append(
                Word(
                    (float(left) + float(right)) / 2,
                    (float(top) + float(bottom)) / 2,
                    float(left),
                    html.unescape(text),
                )
            )
        pages.append(words)
    return pages


def _page_rules(path: Path, page: int) -> tuple[list[VerticalRule], list[HorizontalRule]]:
    svg = _run(["pdftocairo", "-svg", "-f", str(page), "-l", str(page), str(path), "-"])
    vertical: list[VerticalRule] = []
    horizontal: list[HorizontalRule] = []
    # Highlighted PDFs keep page drawing inside <defs>, so select painted paths
    # everywhere; glyph outlines and clip paths carry no colour.
    for tag in re.findall(r'<path\b[^>]*(?:fill|stroke)="rgb[^>]*>', svg):
        data = re.search(r'\bd="([^"]*)"', tag)
        if not data:
            continue
        matrix = re.search(r'transform="matrix\(([^)]*)\)"', tag)
        a, b, c, d, e, f = (
            [float(value) for value in re.split(r"[,\s]+", matrix.group(1).strip())]
            if matrix
            else (1.0, 0.0, 0.0, 1.0, 0.0, 0.0)
        )
        for subpath in re.split(r"(?=M)", data.group(1)):
            values = [float(value) for value in re.findall(r"-?\d+(?:\.\d+)?", subpath)]
            if len(values) < 4:
                continue
            points = list(zip(values[::2], values[1::2], strict=False))
            xs = [a * x + c * y + e for x, y in points]
            ys = [b * x + d * y + f for x, y in points]
            width, height = max(xs) - min(xs), max(ys) - min(ys)
            if width <= RULE_THICKNESS and height >= MIN_RULE_LENGTH:
                vertical.append(VerticalRule((min(xs) + max(xs)) / 2, min(ys), max(ys)))
            elif height <= RULE_THICKNESS and width >= MIN_RULE_LENGTH:
                horizontal.append(HorizontalRule((min(ys) + max(ys)) / 2, min(xs), max(xs)))
    return vertical, horizontal


def _distinct(values: list[float]) -> list[float]:
    result: list[float] = []
    for value in sorted(values):
        if not result or value - result[-1] > TOLERANCE:
            result.append(value)
    return result


def _lines(words: list[Word]) -> list[str]:
    lines: list[list[Word]] = []
    for word in sorted(words, key=lambda item: item.y):
        if lines and abs(word.y - lines[-1][0].y) <= 3:
            lines[-1].append(word)
        else:
            lines.append([word])
    return [
        " ".join(word.text for word in sorted(line, key=lambda item: item.left)) for line in lines
    ]


def _header_columns(
    header: Word, words: list[Word], vertical: list[VerticalRule]
) -> _Columns | None:
    edges = _distinct(
        [
            rule.x
            for rule in vertical
            if rule.top - TOLERANCE <= header.y <= rule.bottom + TOLERANCE
        ]
    )
    if len(edges) < 6:
        return None
    labels = [
        " ".join(
            _lines([w for w in words if left < w.x < right and abs(w.y - header.y) <= 14])
        ).lower()
        for left, right in zip(edges, edges[1:], strict=False)
    ]
    description = next(
        (i for i, label in enumerate(labels) if re.match(r"(?:description|item desc)\b", label)),
        None,
    )
    if description is None or not any("amount" in label for label in labels):
        return None
    unit = next((i for i, label in enumerate(labels) if label in {"unit", "qty unit"}), None)
    return _Columns(edges, description, unit)


def _read_page(
    page: int,
    words: list[Word],
    vertical: list[VerticalRule],
    horizontal: list[HorizontalRule],
    columns: _Columns | None,
    rows: list[TableRow],
) -> _Columns | None:
    headers = [
        (word.y, found)
        for word in sorted(words, key=lambda item: item.y)
        if re.fullmatch(r"Desc(?:ription)?", word.text)
        and (found := _header_columns(word, words, vertical))
    ]
    sections = [(0.0, columns), *headers]
    page_top = True
    for index, (section_top, active) in enumerate(sections):
        if active is None:
            continue
        section_bottom = sections[index + 1][0] if index + 1 < len(sections) else float("inf")
        left = active.edges[active.description]
        right = active.edges[active.description + 1]
        middle = (left + right) / 2
        # Only text beside the description column's own border is inside the table.
        extents = [rule for rule in vertical if abs(rule.x - left) <= TOLERANCE]
        inside = [
            word
            for word in words
            if section_top < word.y < section_bottom
            and any(rule.top <= word.y <= rule.bottom for rule in extents)
        ]
        breaks = _distinct([rule.y for rule in horizontal if rule.left < middle < rule.right])
        bounds = [0.0, *breaks, float("inf")]
        for top, bottom in zip(bounds, bounds[1:], strict=False):
            band = [word for word in inside if top < word.y < bottom]
            if not band or any(word.y == section_top for word in band):
                continue
            cells = [
                _lines([word for word in band if start < word.x < end])
                for start, end in zip(active.edges, active.edges[1:], strict=False)
            ]
            _add_band(page, page_top, active, cells, rows)
            page_top = False
        page_top = False
    return sections[-1][1]


def _add_band(
    page: int, page_top: bool, columns: _Columns, cells: list[list[str]], rows: list[TableRow]
) -> None:
    serial = " ".join(cells[0])
    description = cells[columns.description]
    numbers = [
        number
        for index, cell in enumerate(cells)
        if index not in {0, columns.description}
        and (number := _number("".join(cell))) is not None
    ]
    unit = join_wrapped_lines(cells[columns.unit]) if columns.unit is not None else ""
    previous = rows[-1] if rows else None
    crosses_page = page_top and previous is not None and previous.page_end == page - 1
    if re.fullmatch(r"\d+", serial) and len(numbers) >= 3:
        other_cells = [
            " ".join(cell)
            for index, cell in enumerate(cells)
            if cell and index != columns.description
        ]
        row = TableRow(
            page, serial, set(numbers), unit or None, other_cells, list(description), page
        )
        if crosses_page and not previous.serial:
            # The serial was drawn on the second half of a split row.
            row.description_lines = previous.description_lines + row.description_lines
            row.page = previous.page
            rows.pop()
        rows.append(row)
    elif not serial and not numbers and description:
        if crosses_page:
            previous.description_lines.extend(description)
            previous.page_end = page
        else:
            rows.append(TableRow(page, "", set(), None, [], list(description), page))
    else:
        # Summary and total rows own their continuation; it must not reach an item.
        rows.append(TableRow(page, NON_ITEM, set(), None, page_end=page))


def _number(value: str) -> Decimal | None:
    cleaned = value.replace(",", "")
    if not re.fullmatch(r"\d+(?:\.\d+)?", cleaned):
        return None
    try:
        return Decimal(cleaned)
    except InvalidOperation:
        return None
