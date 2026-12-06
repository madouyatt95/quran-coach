"""Import the pinned Safha bilingual archive and complete French editorial passages.

Usage: python3 scripts/import_safha.py ARCHIVE FRENCH_DIR
French filenames follow the covered range (103.1-3.md). Missing work stays absent.
"""
import argparse
import hashlib
import json
from pathlib import Path
import re
import tarfile
from tempfile import NamedTemporaryFile

ROOT = Path(__file__).resolve().parents[1]
REV = '9684fc5b28462cfb8e9ec9f66cfecb5d59b557ff'
ARCHIVE_HASH = 'e08faa4ff3b40e0df29540f6915c6070f0a4d8ab3cf30f8635c83b00d9346957'
DEST = ROOT / 'public/tafsirs/safha'

# First paragraph of the new surah, as written in the pinned source. At 1/2
# the basmala precedes the title; its Arabic paragraph ends with a space.
SURAH_OPENINGS = {
    2: {
        'ar': '[بِسْمِ اللَّهِ الرَّحْمَنِ الرَّحِيمِ] \n\nتَفْسِيرُ سُورَةِ الْبَقَرَةِ',
        'en': 'In the name of God, the Most Gracious, the Most Merciful\n\nTafsir of Surat al-Baqarah',
    },
    29: {'ar': 'تَفْسِيرُ سورة العنكبوت', 'en': 'Tafsir of Surat al-Ankabut'},
    36: {'ar': 'تَفْسِيرُ سُورَةِ يس', 'en': 'Tafsir of Surat Ya-Sin'},
    67: {'ar': 'تَفْسِيرُ سُورَةِ الْمُلْكِ', 'en': 'Commentary on Surat al-Mulk'},
}


def align_surah_openings(result):
    for surah, openings in SURAH_OPENINGS.items():
        previous = result[surah - 1]['blocks'][-1]
        first = result[surah]['blocks'][0]
        for language, opening in openings.items():
            # Move only the boundary. All characters, paragraph breaks and
            # their order are preserved when the two blocks are joined again.
            combined = previous[language] + '\n\n' + first[language]
            marker = '\n\n' + opening + '\n\n'
            if combined.count(marker) != 1:
                raise ValueError(f'Frontière {surah - 1}/{surah} ambiguë en {language}')
            boundary = combined.index(marker)
            previous[language] = combined[:boundary]
            first[language] = combined[boundary + 2:]


def write_if_changed(path, text):
    data = text.encode('utf-8')
    try:
        if path.read_bytes() == data:
            return
        mode = path.stat().st_mode & 0o777
    except FileNotFoundError:
        mode = 0o644
    handle = NamedTemporaryFile(dir=path.parent, delete=False)
    temporary = Path(handle.name)
    try:
        with handle:
            handle.write(data)
        temporary.chmod(mode)
        temporary.replace(path)
    finally:
        temporary.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive', type=Path)
    parser.add_argument('french', type=Path)
    args = parser.parse_args()
    if hashlib.sha256(args.archive.read_bytes()).hexdigest() != ARCHIVE_HASH:
        raise ValueError('Archive différente de la révision retenue')
    chapters = json.loads((ROOT / 'src/lib/interactiveMushaf/chapters.json').read_text())
    paths = {p.stem.replace('.', ':'): p for p in args.french.glob('*.md')}
    references = {}
    result = {}
    with tarfile.open(args.archive) as source:
        prefix = 'tafsir-ibn-kathir-english-' + REV
        for line in source.extractfile(prefix + '/corpus/ibn-kathir-en-safha.jsonl'):
            row = json.loads(line)
            if row['ayah_key'] in references:
                raise ValueError('Verset en double : ' + row['ayah_key'])
            references[row['ayah_key']] = (row['covers'], row['content'])
        for chapter in chapters:
            s = chapter['id']
            member, = [name for name in source.getnames() if name.startswith(f'{prefix}/surahs/{s:03}-')]
            md = source.extractfile(member).read().decode()
            blocks = []
            next_verse = 1
            for key, body in re.findall(r'^## (\d+:\d+(?:-\d+)?) [^\n]*\n(.*?)(?=^## \d+:|\Z)', md, re.M | re.S):
                surah, span = key.split(':')
                bounds = list(map(int, span.split('-')))
                start, end = bounds[0], bounds[-1]
                en, ar = re.split(r'^### Source \(Arabic\)[^\n]*\n', body, flags=re.M)
                en = en.split('### Translation\n', 1)[1].strip()
                ar = ar.strip().removesuffix('---').strip()
                if int(surah) != s or start != next_verse or end < start or not re.search('[ء-ي]', ar):
                    raise ValueError('Passage arabe incohérent : ' + key)
                for verse in range(start, end + 1):
                    if references.pop(f'{s}:{verse}') != (key, en):
                        raise ValueError('Index bilingue incohérent : ' + key)
                block = dict(start=start, end=end, ar=ar, en=en)
                if key in paths:
                    fr = paths.pop(key).read_text().strip()
                    if not fr or '[chain]' in fr or '</invoke>' in fr:
                        raise ValueError('Texte français invalide : ' + key)
                    block['fr'] = fr
                blocks.append(block)
                next_verse = end + 1
            if next_verse != chapter['count'] + 1:
                raise ValueError('Sourate incomplète : ' + str(s))
            result[s] = dict(source=member.split('/')[-1], blocks=blocks)
    if paths or references:
        raise ValueError('Références restantes sans correspondance')
    align_surah_openings(result)
    checked_directory = args.french / 'automatique'
    if checked_directory.is_dir():
        from assemble_safha_local import add_checked_passages
        add_checked_passages(result, checked_directory)
    DEST.mkdir(parents=True, exist_ok=True)
    for s, edition in result.items():
        # Separate language files keep a single passage lookup small on mobile.
        for lang in ('fr', 'ar', 'en'):
            data = []
            for block in edition['blocks']:
                if lang in block:
                    entry = {'start': block['start'], 'end': block['end'], 'text': block[lang]}
                    if lang == 'fr' and block.get('review'):
                        entry['review'] = block['review']
                    data.append(entry)
            path = DEST / f'{s}.{lang}.json'
            write_if_changed(path, json.dumps({'source': edition['source'], 'blocks': data}, ensure_ascii=False, separators=(',', ':')))
    french_ranges = [[s, b['start'], b['end']] for s, ch in result.items() for b in ch['blocks'] if 'fr' in b]
    write_if_changed(ROOT / 'src/lib/safhaFrenchPassages.json', json.dumps(french_ranges) + '\n')
    count = sum(len(ch['blocks']) for ch in result.values())
    french = sum('fr' in b for ch in result.values() for b in ch['blocks'])
    print(f'{len(result)} sourates, {count} passages bilingues, {french} passages français.')


if __name__ == '__main__':
    main()
