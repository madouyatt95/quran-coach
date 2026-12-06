"""Assemble complete Arabic-checked passages for the local French edition."""
import json
from pathlib import Path
import subprocess
import sys
from tempfile import NamedTemporaryFile

from draft_safha_local import ROOT, digest, sections


def filename(surah, first, last):
    return f'{surah}.{first}' + (f'-{last}' if first != last else '')


def segment_keys(surah, first, last, arabic):
    return [digest(f'{surah}:{first}-{last}:{i}:{text}') for i, text in enumerate(sections(arabic), 1)]


def add_checked_passages(corpus, folder):
    """The importer calls this *after* restoring the original chapter boundaries."""
    for path in sorted(folder.glob('*.json')):
        item = json.loads(path.read_text(encoding='utf-8'))
        surah, first, last = item['range']
        block = next(b for b in corpus[surah]['blocks'] if (b['start'], b['end']) == (first, last))
        if 'fr' in block:
            continue  # The editor's signed-off text takes precedence.
        keys = segment_keys(surah, first, last, block['ar'])
        parts = item['segments']
        text = item['text']
        if (path.stem != filename(surah, first, last) or not item.get('checkVersion')
                or item['sourceSha256'] != digest(block['ar']) or not keys
                or keys != [part['source'] for part in parts]
                or any(not part['text'].strip() or digest(part['text']) != part['sha256'] for part in parts)
                or text != '\n\n'.join(part['text'] for part in parts)):
            raise ValueError(f'Traduction locale sans correspondance exacte avec la source : {path.name}')
        block.update(fr=text, review='local-models')


def ready_item(db, surah, block, version):
    first, last, arabic = block['start'], block['end'], block['text']
    parts = []
    for key in segment_keys(surah, first, last, arabic):
        row = db.execute("""SELECT a.french FROM machine_audits a JOIN segments s ON s.id=a.id
            WHERE s.id=? AND s.draft_stop='stop' AND s.review_stop='stop' AND
                  a.basis=s.comparison AND a.version=? AND a.status='checked'""", (key, version)).fetchone()
        if not row or not row[0] or not row[0].strip():
            return None
        text = row[0].strip()
        parts.append({'source': key, 'sha256': digest(text), 'text': text})
    if parts:
        return {'range': [surah, first, last], 'sourceSha256': digest(arabic), 'checkVersion': version,
                'segments': parts, 'text': '\n\n'.join(p['text'] for p in parts)}


def write_atomic(path, data):
    with NamedTemporaryFile(dir=path.parent, mode='w', encoding='utf-8', delete=False) as tmp:
        tmp.write(data)
    Path(tmp.name).replace(path)


def assemble_results(db, archive, final=False):
    """Refresh only after a whole new passage qualifies. Restart repairs an interrupted import."""
    from audit_safha_local import VERSION
    if not db.execute("SELECT 1 FROM sqlite_master WHERE name='machine_audits'").fetchone():
        return
    folder = ROOT / 'scripts/tafsir-fr'
    output = folder / 'automatique'
    delivered = {tuple(k) for k in json.loads((ROOT / 'src/lib/safhaFrenchPassages.json').read_text())}
    # Using the current queue excludes stale segments from superseded chapter boundaries.
    groups = db.execute("""SELECT s.surah,s.start,s.end FROM segments s
                        JOIN pending p ON p.id=s.id LEFT JOIN machine_audits a ON a.id=s.id
                        GROUP BY s.surah,s.start,s.end HAVING count(*)=count(CASE
                            WHEN a.status='checked' AND a.version=? AND a.basis=s.comparison
                            AND s.draft_stop='stop' AND s.review_stop='stop' THEN 1 END)""", (VERSION,)).fetchall()
    changed = False
    for surah, first, last in groups:
        name = filename(surah, first, last)
        if (folder / (name + '.md')).is_file() or (surah, first, last) in delivered:
            continue
        chapter = json.loads((ROOT / f'public/tafsirs/safha/{surah}.ar.json').read_text())
        block = next(b for b in chapter['blocks'] if (b['start'], b['end']) == (first, last))
        item = ready_item(db, surah, block, VERSION)
        if not item:
            continue
        output.mkdir(exist_ok=True)
        path = output / (name + '.json')
        write_atomic(path, json.dumps(item, ensure_ascii=False) + '\n')
        changed = True
    if changed or final:
        subprocess.run([sys.executable, str(ROOT / 'scripts/import_safha.py'), str(archive), str(folder)], check=True)
