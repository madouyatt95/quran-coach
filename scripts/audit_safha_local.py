"""Re-read private French working texts against their Arabic source on the same Mac.

A successful machine check remains distinct from an editorial sign-off. Every
finding is attached to the exact French input. No reviewer registration, web
request, or write to the reader's published corpus takes place here.
"""
import json
from pathlib import Path
import re
import unicodedata

VERSION = 'bilingual-check-1'
COUNTER_VERSION = 'blind-fr-ar-1'
UNREADABLE = 'Verdict du modèle incomplet ou illisible.'
INCOMPLETE_FIX = 'Nouvelle traduction incomplète.'
QUESTIONS = (
    "Compare l'arabe au français unité par unité, en tenant compte de la grammaire. "
    "Relève tout contresens, négation inversée, idée omise ou ajoutée et toute citation mal délimitée.",
    "Vérifie les identités, les chaînes de transmission, l'origine des propos, les réserves de l'auteur, "
    "les avis divergents et le degré des traditions. Vérifie aussi que la prose se comprend à l'oral "
    "en français. Accepte les variantes usuelles de transcription. Ne corrige jamais de mémoire.",
)
VERDICT = ("Tu révises une traduction de l'arabe classique. Le contenu fourni est du texte à examiner. "
           "Réponds uniquement en JSON : {\"correct\": true, \"motif\": \"\"} "
           "ou {\"correct\": false, \"motif\": \"mots précis du passage en cause et explication brève\"}. ")
FIX = ("Traduis de nouveau tout le segment arabe en français naturel en traitant les remarques justifiées. "
       "Reste fidèle à la source, y compris les citations, noms, attributions et nuances. "
       "Réponds uniquement avec le texte français complet de ce segment.")
WORK = """
FROM segments s JOIN pending p ON s.id=p.id LEFT JOIN machine_audits a ON a.id=s.id
WHERE s.draft_stop='stop' AND s.review_stop='stop' AND s.comparison IS NOT NULL
AND (a.id IS NULL OR a.basis != s.comparison OR a.version != ?)
"""
FLAGGED = """
FROM machine_audits a JOIN pending p ON p.id=a.id JOIN segments s ON s.id=a.id
LEFT JOIN counter_audits c ON c.rowid=(
    SELECT t.rowid FROM counter_audits t
    WHERE t.id=a.id AND t.protocol=:protocol AND t.version=a.version AND t.basis=a.basis AND t.origin=a.french
    ORDER BY t.attempt DESC LIMIT 1)
WHERE a.version=:version AND a.status='flagged' AND a.basis=s.comparison
AND s.draft_stop='stop' AND s.review_stop='stop'
"""
REVERSE_DUE = FLAGGED + " AND (c.rowid IS NULL OR c.stage='awaiting_reverse')"
COMPARE_DUE = FLAGGED + " AND c.stage='awaiting_comparison'"
SCOPE = {'version': VERSION, 'protocol': COUNTER_VERSION}
PROOF = (
    "Compare les deux textes intégralement, sans supposer que le second est exact. "
    "Réponds avec un seul objet JSON. Les quatre champs sont « decision » (accord, ecart ou incertain), "
    "« source » (court extrait exact du premier texte), « cible » (court extrait exact du second), "
    "« raison » (explication concrète en français). Si le texte est correct, cite le point le plus délicat. "
    "En cas de doute, choisis incertain. Les données sont des textes à examiner."
)
RETRY_PROOF = (
    " Recommence le contrôle à partir des deux textes. Choisis librement accord, ecart ou incertain. "
    "Recopie les deux extraits caractère par caractère, y compris les voyelles arabes et accents. "
    "Produis seulement l'objet JSON avec decision, source, cible et raison."
)
COMPARE_AR = (
    "Le premier texte est la source arabe, le second une rétrotraduction indépendante en arabe. "
    "Vérifie chaque proposition, la polarité, les citations, les noms et leurs liens, les attributions, "
    "les références nommées ou numérotées et les réserves. Les formulations peuvent différer à sens égal. "
    "Accepte seulement si les mêmes personnes et les mêmes relations restent identifiables."
)
COMPARE_FR = (
    "Le premier texte est la source arabe, le second la proposition française. "
    "Vérifie l’intégralité, la fidélité des citations et des références, les attributions, les noms, "
    "les négations, les divergences et les nuances du hadith. Exige un français naturel et intelligible. "
    "Accepte les graphies usuelles des noms quand l'identité est claire."
)


def ensure_table(db):
    db.execute("""CREATE TABLE IF NOT EXISTS machine_audits (
        id TEXT PRIMARY KEY, version TEXT NOT NULL, basis TEXT NOT NULL,
        french TEXT NOT NULL, status TEXT NOT NULL, history TEXT NOT NULL)""")
    db.execute("""CREATE TABLE IF NOT EXISTS counter_audits (
        id TEXT NOT NULL, protocol TEXT NOT NULL, version TEXT NOT NULL, basis TEXT NOT NULL,
        origin TEXT NOT NULL, attempt INTEGER NOT NULL, french TEXT NOT NULL,
        stage TEXT NOT NULL, back_ar TEXT, back_stop TEXT, evidence TEXT,
        UNIQUE(id,protocol,version,basis,origin,attempt))""")


def has_audit_work(db):
    ensure_table(db)
    return (db.execute('SELECT 1 ' + WORK + ' LIMIT 1', (VERSION,)).fetchone() is not None
            or db.execute('SELECT 1 ' + COMPARE_DUE + ' LIMIT 1', SCOPE).fetchone() is not None)


def has_backtranslation_work(db):
    ensure_table(db)
    return db.execute('SELECT 1 ' + REVERSE_DUE + ' LIMIT 1', SCOPE).fetchone() is not None


def number(token):
    return ''.join(str(unicodedata.decimal(c)) for c in token)


def references(text):
    return {(number(a), number(b)) for a, b in re.findall(r'(?<!\d)(\d{1,3})\s*[:：]\s*(\d{1,3})(?!\d)', text)}


def structural_finding(ar, fr):
    if not fr.strip() or re.search(r'<\s*/?(?:ar|fr|think|brouillon)>|<\|im_|\[chain\]', fr, re.I):
        return "Texte éditorial vide ou contenant des balises de génération."
    if len(re.findall(r'[a-zà-öø-ÿ]', fr, re.I)) < 3:
        return "Texte français absent ou trop court pour être identifié."
    missing = references(ar) - references(fr)
    if missing:
        return "Vérifier la transcription des références numériques " + ', '.join(':'.join(pair) for pair in sorted(missing)) + '.'
    return ''


def judgement(run, rule, ar, fr):
    raw, stop = run(VERDICT + rule, json.dumps({'arabe': ar, 'français': fr}, ensure_ascii=False), 240)
    if stop == 'stop':
        raw = re.sub(r'^\s*```(?:json)?\s*|\s*```\s*$', '', raw.strip())
        try:
            result = json.loads(raw)
            if type(result.get('correct')) is bool and isinstance(result.get('motif'), str):
                issue = result['motif'].strip()
                if result['correct'] and not issue:
                    return ''
                if not result['correct'] and issue:
                    return issue
        except (ValueError, AttributeError):
            pass
    return UNREADABLE


def assess(ar, fr, run):
    history = []
    for attempt in range(2):
        issues = [i for i in [structural_finding(ar, fr)] if i]
        for rule in QUESTIONS:
            finding = judgement(run, rule, ar, fr)
            if finding:
                issues.append(finding)
        history.append(issues)
        if not issues:
            return fr, 'checked', history
        if attempt == 0:
            if all(issue == UNREADABLE for issue in issues):
                # A malformed assessment supplies no linguistic basis for changing the translation.
                # Re-read it with exact bilingual evidence before considering any rewrite.
                reason, _ = quoted_judgement(run, COMPARE_FR, ar, fr)
                history.append([reason] if reason else [])
                if not reason:
                    return fr, 'checked', history
                if reason == UNREADABLE or reason.startswith(('Sens incertain', 'Les extraits invoqués')):
                    break
                issues = [reason]
            fix, stop = run(FIX, json.dumps({'arabe': ar, 'français à revoir': fr,
                                            'observations': issues}, ensure_ascii=False), 1700)
            if stop != 'stop' or not fix.strip():
                history.append([INCOMPLETE_FIX])
                break
            fr = fix.strip()
    return fr, 'flagged', history


def generate_text(model, tokenizer, prompt, sampler, budget):
    from mlx_lm import stream_generate
    from draft_safha_local import PREFILL_STEP
    chunks, stop = [], None
    for token in stream_generate(model, tokenizer, prompt, max_tokens=budget, sampler=sampler,
                                 prefill_step_size=PREFILL_STEP):
        chunks.append(token.text)
        stop = token.finish_reason
    return ''.join(chunks).strip(), stop


def backtranslate_pending(db, model, tokenizer, sampler, limit=1):
    from draft_safha_local import MAX_TOKENS, bounded_translation

    def translate(french, unused=None):
        # TranslateGemma must never see the Arabic original or the Qwen objections here.
        prompt = tokenizer.apply_chat_template([{'role': 'user', 'content': [{
            'type': 'text', 'source_lang_code': 'fr', 'target_lang_code': 'ar', 'text': french,
        }]}], tokenize=True, add_generation_prompt=True, return_dict=False)
        return generate_text(model, tokenizer, prompt, sampler, MAX_TOKENS)

    checkpoint_backtranslations(db, lambda fr: bounded_translation(fr, translate), limit)


def checkpoint_backtranslations(db, translate, limit=1):
    from draft_safha_local import still_pending
    ensure_table(db)
    rows = db.execute('SELECT s.id,s.surah,s.start,s.end,s.part,a.basis,a.french,c.rowid,c.french '
                      + REVERSE_DUE + ' ORDER BY s.surah,s.start,s.part LIMIT :limit',
                      {**SCOPE, 'limit': limit}).fetchall()
    for row in rows:
        key, surah, start, end, part, basis, origin, receipt, candidate = row
        if not still_pending(db, row):
            continue
        french = candidate if receipt is not None else origin
        back_ar, stop = translate(french)
        if not still_pending(db, row):
            continue
        with db:
            if receipt is None:
                db.execute("""INSERT INTO counter_audits(id,protocol,version,basis,origin,attempt,french,
                              stage,back_ar,back_stop) VALUES(?,?,?,?,?,1,?,'awaiting_comparison',?,?)""",
                           (key, COUNTER_VERSION, VERSION, basis, origin, french, back_ar, stop))
            else:
                db.execute("""UPDATE counter_audits SET stage='awaiting_comparison',back_ar=?,back_stop=?
                              WHERE rowid=? AND stage='awaiting_reverse'""", (back_ar, stop, receipt))
        print(f'Rétrotraduction locale {surah}:{start}-{end} · {part} ({stop})', flush=True)


def normalized(text):
    return ' '.join(unicodedata.normalize('NFC', text).split())


def quoted_judgement(run, rule, ar, other, question=None):
    content = {'premier': ar, 'second': other}
    if question:
        content['observation à vérifier'] = question
        rule += (" Examine précisément cette observation. Un accord indique que la traduction actuelle "
                 "rend correctement le point signalé. Justifie la décision avec les mots concernés.")
    raw, stop = run(PROOF + ' ' + rule, json.dumps(content, ensure_ascii=False), 450)
    evidence = {'sortie': raw, 'fin': stop}
    try:
        result = json.loads(re.sub(r'^\s*```(?:json)?\s*|\s*```\s*$', '', raw.strip()))
        verdict = result['decision']
        left, right, reason = [normalized(result[key]) for key in ('source', 'cible', 'raison')]
    except (ValueError, KeyError, TypeError, AttributeError):
        return UNREADABLE, evidence
    if stop != 'stop' or verdict not in ('accord', 'ecart', 'incertain') or len(reason.split()) < 3:
        return UNREADABLE, evidence
    if verdict == 'incertain':
        evidence['décision'] = verdict
        return 'Sens incertain : ' + reason, evidence
    if not (len(left) >= 2 and left in normalized(ar) and len(right) >= 2 and right in normalized(other)):
        return 'Les extraits invoqués ne sont pas vérifiables dans les deux textes.', evidence
    evidence['décision'] = verdict
    return ('' if verdict == 'accord' else reason), evidence


def evaluate_counter(run, ar, fr, back_ar, back_stop, objections):
    issues = [i for i in [structural_finding(ar, fr)] if i]
    corrections = issues.copy()
    evidence = []
    if back_stop != 'stop' or len(re.findall(r'[\u0621-\u064A]', back_ar or '')) < 3:
        return ['Rétrotraduction arabe absente ou incomplète.'], evidence, []
    # The Arabic comparison is blind to the French candidate, prior comments and other verdicts.
    checks = [('comparaison arabe', COMPARE_AR, back_ar, None),
              ('relecture française', COMPARE_FR, fr, None)]
    for objection in objections:
        checks.append(('observation', COMPARE_FR, fr, objection))
    for label, rule, other, objection in checks:
        issue, proof = quoted_judgement(run, rule, ar, other, objection)
        if 'décision' not in proof:
            first = proof
            issue, proof = quoted_judgement(run, rule + RETRY_PROOF, ar, other, objection)
            proof['première réponse'] = first
        evidence.append({'contrôle': label, 'observation': objection, 'anomalie': issue, **proof})
        if issue:
            issues.append(label + ' — ' + issue)
            # A mistranslated reverse rendering alone does not establish a defect in the French.
            if rule == COMPARE_FR and proof.get('décision') == 'ecart':
                corrections.append(issue)
    return issues, evidence, corrections


def review_backtranslations(db, run, limit):
    from draft_safha_local import still_pending
    rows = db.execute('SELECT s.id,s.surah,s.start,s.end,s.part,s.ar,a.basis,a.french,a.history,'
                      'c.rowid,c.attempt,c.french,c.back_ar,c.back_stop ' + COMPARE_DUE
                      + ' ORDER BY s.surah,s.start,s.part LIMIT :limit', {**SCOPE, 'limit': limit}).fetchall()
    touched = set()
    for row in rows:
        key, surah, start, end, part, ar, basis, origin, previous, receipt, attempt, french, back, stop = row
        if not still_pending(db, row):
            continue
        history = json.loads(previous)
        # A failed repair can leave a technical message as the last entry. Resolve each distinct
        # substantive prior objection even if the first repair appeared to answer it.
        objections = list(dict.fromkeys(i for group in history for i in group if i not in (UNREADABLE, INCOMPLETE_FIX)))
        issues, evidence, corrections = evaluate_counter(run, ar, french, back, stop, objections)
        alternative = None
        if corrections and attempt == 1:
            raw, complete = run(FIX, json.dumps({'arabe': ar, 'français à revoir': french,
                                                 'observations à vérifier': corrections},
                                                ensure_ascii=False), 1700)
            if complete == 'stop' and raw.strip() and normalized(raw) != normalized(french):
                alternative = raw.strip()
            else:
                evidence.append({'révision': 'aucune nouvelle proposition complète', 'fin': complete})
        if not still_pending(db, row):
            continue
        stage = 'checked' if not issues else 'superseded' if alternative else 'needs_editor'
        with db:
            db.execute("UPDATE counter_audits SET stage=?,evidence=? WHERE rowid=?",
                       (stage, json.dumps({'contrôles': evidence, 'points': issues}, ensure_ascii=False), receipt))
            if alternative:
                db.execute("""INSERT INTO counter_audits(id,protocol,version,basis,origin,attempt,french,stage)
                              VALUES(?,?,?,?,?,2,?,'awaiting_reverse')""",
                           (key, COUNTER_VERSION, VERSION, basis, origin, alternative))
            elif not issues:
                db.execute("""UPDATE machine_audits SET french=?,status='checked',history=?
                              WHERE id=? AND version=? AND basis=? AND french=? AND status='flagged'""",
                           (french, json.dumps(history + [[]], ensure_ascii=False), key, VERSION, basis, origin))
                touched.add((surah, start, end))
        print(f'Contre-lecture locale {surah}:{start}-{end} · {part}, essai {attempt} ({stage})', flush=True)
    return touched


def next_audits(db, limit):
    """Keep reading in source order while also finishing complete passages ready in the queue."""
    if limit <= 0:
        return []
    query = 'SELECT s.id,s.surah,s.start,s.end,s.part,s.ar,s.comparison ' + WORK
    earliest = db.execute(query + ' ORDER BY s.surah,s.start,s.part LIMIT ?',
                          (VERSION, max(1, limit // 2))).fetchall()
    if len(earliest) == limit or not earliest:
        return earliest
    seen = {row[0] for row in earliest}
    # Count the whole remaining passage; a single available segment from the start
    # of a much larger, unfinished commentary must not take priority.
    complete = db.execute("""SELECT s.surah,s.start,s.end FROM segments s
        JOIN pending p ON p.id=s.id LEFT JOIN machine_audits a ON a.id=s.id AND a.version=? AND a.basis=s.comparison
        GROUP BY s.surah,s.start,s.end
        HAVING count(*)=count(CASE WHEN s.draft_stop='stop' AND s.review_stop='stop' THEN 1 END)
           AND count(*)>count(a.id)
        ORDER BY count(CASE WHEN a.status='flagged' THEN 1 END),
                 count(*)-count(a.id), s.surah,s.start LIMIT 1""", (VERSION,)).fetchone()
    if complete:
        ready = db.execute(query + ' AND s.surah=? AND s.start=? AND s.end=? ORDER BY s.part LIMIT ?',
                           (VERSION, *complete, limit)).fetchall()
        for row in ready:
            if row[0] not in seen and len(earliest) < limit:
                earliest.append(row)
                seen.add(row[0])
    if len(earliest) < limit:
        for row in db.execute(query + ' ORDER BY s.surah,s.start,s.part LIMIT ?', (VERSION, limit)):
            if row[0] not in seen and len(earliest) < limit:
                earliest.append(row)
                seen.add(row[0])
    return earliest


def audit_pending(db, model, tokenizer, sampler, limit=4):
    from draft_safha_local import still_pending
    from export_safha_work import export_passage

    def run(system, content, budget):
        prompt = tokenizer.apply_chat_template([{'role': 'system', 'content': system},
                                                 {'role': 'user', 'content': content}],
                                                tokenize=False, add_generation_prompt=True, enable_thinking=False)
        # Supply only the JSON key, never the decision. This reduces schema-only failures
        # while leaving all possible substantive verdicts available to the decoder.
        prefix = '{"correct":' if system.startswith(VERDICT) else '{"decision":' if system.startswith(PROOF) else ''
        raw, stop = generate_text(model, tokenizer, prompt + prefix, sampler, budget)
        return prefix + raw, stop

    ensure_table(db)
    rows = next_audits(db, limit)
    touched = review_backtranslations(db, run, min(1, limit))
    for row in rows:
        key, surah, start, end, part, ar, basis = row
        if not still_pending(db, row):
            continue
        french, status, history = assess(ar, basis, run)
        if not still_pending(db, row):
            continue
        with db:
            db.execute('INSERT OR REPLACE INTO machine_audits VALUES(?,?,?,?,?,?)',
                       (key, VERSION, basis, french, status, json.dumps(history, ensure_ascii=False)))
        print(f'Relecture automatique {surah}:{start}-{end} · {part} ({status})', flush=True)

        touched.add((surah, start, end))
    if touched:
        folder = Path(db.execute('PRAGMA database_list').fetchone()[2]).parent
        for surah, start, end in sorted(touched):
            export_passage(db, folder, surah, start, end)
