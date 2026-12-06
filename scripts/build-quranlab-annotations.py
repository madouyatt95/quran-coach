"""Extract the madd and shadda annotations used by the local Quran Lab feedback.

Inputs are the official quran_phonetics.jsonl and Quran-Lab/quran-g2p checkout.
Each ayah keeps the reference token sequence so the app can reject an annotation
if a later SDK reference changes its phonetic alignment.
"""
import base64
import collections
import json
from pathlib import Path
import sys


def madd_class(rules):
    if any(rule.startswith(('R187', 'R188', 'R011_MUQATTAAT')) for rule in rules):
        return 'lazim'
    if any(rule.startswith('R185_MUTTASIL') for rule in rules):
        return 'muttasil'
    if any(rule.startswith(('R186_MUNFASIL', 'R189_AARED', 'R184_SILAH_KUBRA')) for rule in rules):
        return 'free'
    return 'fixed2'


def build(source, engine, output):
    sys.path.insert(0, str(engine / 'src'))
    from quran_g2p import tokenlayer_tj3 as tj3

    records = collections.defaultdict(list)
    with source.open(encoding='utf-8') as input_file:
        for line in input_file:
            ayah = json.loads(line)
            phones = ayah['phones']
            labels, phonetic_indices = tj3.phones_to_tj3_units([[phone] for phone in phones])
            ids = [tj3.INDEX[label] for label in labels]
            assert ayah['ayah'] == len(records[ayah['surah']]) + 1
            stripped = {}
            for index, value in enumerate(ids):
                if value != tj3.INDEX[tj3.WORD]:
                    stripped[index] = len(stripped)
            geminate = set()
            lengthening = {}

            assert len(phones) == len(phonetic_indices)
            for phone, phonetic_index in zip(phones, phonetic_indices):
                if phonetic_index not in stripped:
                    continue
                unit = stripped[phonetic_index]
                if phone['geminated'] and 2 <= ids[phonetic_index] <= 29:
                    geminate.add(unit)
                if phone['kind'] == 'madd' and 'length' in phone and 34 <= ids[phonetic_index] <= 36:
                    scoring = phone['length']['scoring']
                    assert scoring and all(type(duration) is int and 2 <= duration <= 6 for duration in scoring)
                    assert unit not in lengthening
                    lengthening[unit] = [unit, madd_class(phone.get('rules', ())), scoring]

            records[ayah['surah']].append([
                base64.b64encode(bytes(ids)).decode('ascii'),
                list(lengthening.values()),
                sorted(geminate),
            ])

    assert set(records) == set(range(1, 115))
    assert sum(map(len, records.values())) == 6236
    # Compare one worked example in the published reference.
    assert list(base64.b64decode(records[1][0][0])) == [3, 32, 13, 25, 32, 1, 24, 34, 27, 32, 1, 11, 31, 7, 25, 34, 26, 32, 1, 11, 31, 7, 35, 25]
    assert records[1][0][2] == [5, 9, 16]
    assert records[2][4][1][0] == [3, 'muttasil', [4, 5, 6]]

    output.mkdir(parents=True, exist_ok=True)
    for chapter, rows in records.items():
        (output / f'{chapter}.json').write_text(json.dumps(rows, separators=(',', ':')) + '\n', encoding='utf-8')


if __name__ == '__main__':
    if len(sys.argv) != 4:
        sys.exit('Usage: build-quranlab-annotations.py quran_phonetics.jsonl quran-g2p output-directory')
    build(*(Path(argument) for argument in sys.argv[1:]))
