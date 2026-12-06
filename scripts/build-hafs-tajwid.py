#!/usr/bin/env python3
"""Project pinned Hafs tajwid spans onto the application's verified word text."""

from __future__ import annotations

import argparse
from collections import defaultdict
import hashlib
import json
from pathlib import Path
import re
import unicodedata


ROOT = Path(__file__).resolve().parents[1]
ANNOTATION_SHA256 = "151d616ad37a4cc21a80f20d5e1104c5b408375107ddd4d71247dea4c05ebf67"
TANZIL_SHA256 = "abe6447a5d29bb126383ba9120628060cf96dc9ef5b402a506fc251f6ed0b9a2"
RULES = {
    "ghunnah": "ghunnah",
    "hamzat_wasl": "ham_wasl",
    "idghaam_ghunnah": "idgham_ghunnah",
    "idghaam_mutajanisayn": "idgham_mutajanisayn",
    "idghaam_mutaqaribayn": "idgham_mutaqaribayn",
    "idghaam_no_ghunnah": "idgham_wo_ghunnah",
    "idghaam_shafawi": "idgham_shafawi",
    "ikhfa": "ikhafa",
    "ikhfa_shafawi": "ikhafa_shafawi",
    "iqlab": "iqlab",
    "lam_shamsiyyah": "laam_shamsiyah",
    "madd_2": "madda_normal",
    "madd_246": "madda_permissible",
    "madd_6": "madda_necessary",
    "madd_munfasil": "madda_separated",
    "madd_muttasil": "madda_obligatory",
    "qalqalah": "qalqalah",
    "silent": "silent",
}
RULE_IDS = sorted(set(RULES.values()))
OMITTED = re.compile(r"[\sـ\u0610-\u061a\u064b-\u065f\u06d6-\u06e4\u06e6-\u06ed\u08d3-\u08ff]")


def read_pinned(path: Path, sha256: str) -> str:
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != sha256:
        raise ValueError(f"Unknown edition: {path.name}")
    return data.decode("utf-8-sig")


def ayah_units(text: str, dropped: int | None = None) -> list[tuple[str, int]]:
    """Page and pause marks do not consume a letter; dots and hamza stay in order."""
    result = []
    for index, character in enumerate(text):
        if index != dropped:
            decomposed = unicodedata.normalize("NFD", character)
            decomposed = decomposed.replace("\u0654", "ء").replace("\u0655", "ء")
            result.extend((key, index) for key in OMITTED.sub("", decomposed))
    return result


def equivalent_mark(mark: str) -> str:
    if mark == "\u06e1":
        return "\u0652"
    return mark


def offsets_for_word(word: str, verse_offset: int, annotated: dict[int, str]) -> list[list[int]]:
    runs: list[list[int]] = []
    for index in range(len(word)):
        rule = annotated.get(verse_offset + index)
        if rule is not None:
            rule_index = RULE_IDS.index(rule)
            if runs and runs[-1][1] == index and runs[-1][2] == rule_index:
                runs[-1][1] += 1
            else:
                runs.append([index, index + 1, rule_index])
    return runs


def checksum(text: str) -> str:
    value = 0x811c9dc5
    for character in text:
        if ord(character) > 0xffff:
            raise ValueError("Unexpected non-BMP text")
        value = (value ^ ord(character)) * 0x01000193 & 0xffffffff
    return f"{value:08x}"


def project(source: str, words: list[str], annotations: list[dict], ref: tuple[int, int]) -> list:
    start = 0
    if ref[0] not in (1, 9) and ref[1] == 1:
        # Source includes the prefixed basmala; the verified mushaf has its own row.
        prefix = re.match(r"(?:\S+ +){4}", source)
        if prefix is None:
            raise ValueError(f"Missing basmala in verse {ref}")
        start = prefix.end()
    reading = source[start:]
    target = " ".join(words)
    dropped = None
    if ref in {(12, 39), (12, 41)}:
        # The dagger alif is associated with an extra unpronounced carrier yā in the 2017 spelling.
        if not reading.startswith("يَٰصَىٰحِبَىِ") or not target.startswith("يَـٰصَـٰحِبَىِ"):
            raise ValueError(f"Unexpected spelling for {ref}")
        dropped = reading.index("ى")
    incoming = ayah_units(reading, dropped)
    outgoing = ayah_units(target)
    if [key for key, _ in incoming] != [key for key, _ in outgoing]:
        raise ValueError(f"Mismatched Qur’anic letters in verse {ref}")
    source_rules: dict[int, str] = {}
    # Some source rules overlap. Preserve the innermost explicit annotation first.
    for annotation in sorted(annotations, key=lambda a: a["end"] - a["start"], reverse=True):
        low, high = annotation["start"], annotation["end"]
        if not 0 <= low < high <= len(source):
            raise ValueError(f"Invalid annotation bounds in verse {ref}")
        for offset in range(max(low - start, 0), high - start):
            source_rules[offset] = RULES[annotation["rule"]]
    result: dict[int, str] = {}
    for unit, ((_, source_index), (_, target_index)) in enumerate(zip(incoming, outgoing)):
        rule = source_rules.get(source_index)
        if rule:
            result[target_index] = rule
        source_end = incoming[unit + 1][1] if unit + 1 < len(incoming) else len(reading)
        target_end = outgoing[unit + 1][1] if unit + 1 < len(outgoing) else len(target)
        source_marks = defaultdict(list)
        for index in range(source_index + 1, source_end):
            if index != dropped and (unicodedata.category(reading[index]) == "Mn" or reading[index] == "ۦ"):
                source_marks[equivalent_mark(reading[index])].append(source_rules.get(index))
        for index in range(target_index + 1, target_end):
            marks = source_marks.get(equivalent_mark(target[index]), [])
            if marks:
                mark_rule = marks.pop(0)
                if mark_rule:
                    result[index] = mark_rule
    output = []
    offset = 0
    for word_index, word in enumerate(words):
        runs = offsets_for_word(word, offset, result)
        if runs:
            output.append([word_index, runs])
        offset += len(word) + 1
    return [checksum(target), output]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("annotations", type=Path)
    parser.add_argument("tanzil_text", type=Path)
    args = parser.parse_args()
    annotations = json.loads(read_pinned(args.annotations, ANNOTATION_SHA256))
    tanzil = read_pinned(args.tanzil_text, TANZIL_SHA256)
    texts = {
        (int(surah), int(ayah)): text
        for line in tanzil.splitlines()
        if line[:1].isdigit()
        for surah, ayah, text in [line.split("|", 2)]
    }
    source = {(row["surah"], row["ayah"]): row["annotations"] for row in annotations}
    surahs = [
        json.loads((ROOT / "public/tilawa/v2/reference" / f"surah-{s}.json").read_text(encoding="utf-8"))
        for s in range(1, 115)
    ]
    expected_refs = {(s, a) for s, verses in enumerate(surahs, 1) for a in range(1, len(verses) + 1)}
    if expected_refs != set(source) or expected_refs != set(texts) or len(expected_refs) != 6236:
        raise ValueError("Expected the identical 6236-verse Hafs numbering in all sources")
    records = [
        [
            project(texts[s, a], words, source[s, a], (s, a))
            for a, words in enumerate(verses, 1)
        ]
        for s, verses in enumerate(surahs, 1)
    ]
    payload = {"version": 1, "rules": RULE_IDS, "surahs": records}
    destination = ROOT / "public/data/hafs-tajwid-v1.json"
    destination.write_text(json.dumps(payload, separators=(",", ":"), ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"{len(expected_refs)} versets, {sum(bool(v[1]) for s in records for v in s)} avec annotations, {destination.stat().st_size} octets")


if __name__ == "__main__":
    main()
