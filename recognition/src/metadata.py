"""INCLUDE dataset vocabulary and gloss metadata utilities aligned with AI4Bharat OpenHands."""

from __future__ import annotations

import csv
import re
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class Vocabulary:
    """Ordered isolated sign vocabulary matching OpenHands INCLUDEDataset sorting."""

    raw_glosses: list[str]
    labels: list[str]
    gloss_to_id: dict[str, int]
    id_to_gloss: dict[int, str]
    id_to_label: dict[int, str]

    @property
    def num_classes(self) -> int:
        return len(self.raw_glosses)


def normalize_gloss_label(raw_gloss: str) -> str:
    """Strip numeric or prefix numbering such as '1.Dog' -> 'Dog' while preserving meaning."""
    return re.sub(r"^\d+\.", "", raw_gloss).strip()


def load_include_vocabulary(split_csv_path: str | Path) -> Vocabulary:
    """Load unique Word labels sorted lexicographically to match OpenHands INCLUDEDataset."""
    csv_path = Path(split_csv_path)
    if not csv_path.is_file():
        raise FileNotFoundError(f"INCLUDE split metadata CSV not found: {csv_path}")

    with open(csv_path, "r", encoding="utf-8", newline="") as handle:
        reader = csv.DictReader(handle)
        if not reader.fieldnames or "Word" not in reader.fieldnames:
            raise ValueError(f"Expected 'Word' column in split CSV: {csv_path}")
        raw_words = {row["Word"] for row in reader if row.get("Word")}

    if not raw_words:
        raise ValueError(f"No sign glosses found in split CSV: {csv_path}")

    sorted_glosses = sorted(raw_words)
    labels = [normalize_gloss_label(gloss) for gloss in sorted_glosses]
    gloss_to_id = {gloss: idx for idx, gloss in enumerate(sorted_glosses)}
    id_to_gloss = {idx: gloss for idx, gloss in enumerate(sorted_glosses)}
    id_to_label = {idx: label for idx, label in enumerate(labels)}

    return Vocabulary(
        raw_glosses=sorted_glosses,
        labels=labels,
        gloss_to_id=gloss_to_id,
        id_to_gloss=id_to_gloss,
        id_to_label=id_to_label,
    )
