import {useEffect, useState} from 'react';
import {formatDivineNames} from '../lib/divineNames';
import {AVAILABLE_TAFSIRS, fetchTafsir, tafsirPlainText, type TafsirContent} from '../lib/tafsirApi';
import {TafsirReferences} from './TafsirStudyTools';

const SAFHA_SOURCE = 'https://github.com/SafhaJournal/tafsir-ibn-kathir-english/blob/9684fc5b28462cfb8e9ec9f66cfecb5d59b557ff';
const NARRATIVE_SURAHS = [12, 18, 19, 20, 26, 27, 28];
type Edition = typeof AVAILABLE_TAFSIRS[number];

function Source({edition, surah, ayah, file, review}: {edition: Edition; surah: number; ayah: number; file?: string; review?: 'local-models'}) {
    if (edition.type === 'safha') {
        return <details className="tafsir-sources"><summary>Consulter les sources</summary>
            <p>Ibn Kathîr, <i>Tafsîr al-Qur’ân al-‘Azîm</i>. Texte arabe reproduit par Safha. Édition anglaise de Yvette Z, réalisée avec l’aide de l’IA. Traduction française en cours par Quran Coach à partir du texte arabe.</p>
            {review === 'local-models' && <p>Traduction française produite localement, avec relecture automatisée sur le texte arabe.</p>}
            <div className="tafsir-links">
                <a href={SAFHA_SOURCE + (file ? '/surahs/' + file : '/NOTICE.md')} target="_blank" rel="noreferrer">Édition Safha</a>
                {surah === 1 && ayah === 7 && <a href={SAFHA_SOURCE + '/surahs/002-al-baqarah.md'} target="_blank" rel="noreferrer">Suite du texte source de 1:7</a>}
                <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">Licence CC BY 4.0</a>
            </div>
        </details>;
    }
    if (edition.type === 'local') return <p>Sélection de résumés français proposée par Quran Coach.</p>;
    const url = edition.type === 'quranenc'
        ? 'https://quranenc.com/fr/browse/' + edition.id + '/' + surah + '#' + ayah
        : 'https://api.qurancdn.com/api/v4/tafsirs/' + edition.id + '/by_ayah/' + surah + ':' + ayah;
    return <p><a href={url} target="_blank" rel="noreferrer">Consulter cette édition sur {edition.type === 'quranenc' ? 'QuranEnc' : 'Quran.com (API)'}</a></p>;
}

export function TafsirCommentary({edition, surah, ayah, onEdition}: {
    edition: Edition;
    surah: number;
    ayah: number;
    onEdition?: (id: string) => void;
}) {
    const [result, setResult] = useState<{value: TafsirContent | null; failed: boolean}>();
    const [attempt, setAttempt] = useState(0);
    const [dialogues, setDialogues] = useState(false);
    useEffect(() => {
        const controller = new AbortController();
        const show = (value: TafsirContent | null, failed = false) => {
            if (!controller.signal.aborted) setResult({value, failed});
        };
        fetchTafsir(edition.id, surah, ayah, controller.signal).then(value => show(value), () => show(null, true));
        return () => controller.abort();
    }, [edition.id, surah, ayah, attempt]);

    const commentary = result?.value;
    const passage = commentary?.passage;
    const text = tafsirPlainText(commentary?.text || '');
    const pending = !result?.failed && edition.id === 'safha_fr';
    return <>
        {passage && <h2>{passage.start === passage.end ? 'Verset ' + passage.start : 'Commentaire des versets ' + passage.start + ' à ' + passage.end}</h2>}
        {!result ? <p role="status">Chargement du commentaire…</p> : commentary ? <>
            {NARRATIVE_SURAHS.includes(surah) && <button className="tafsir-narrative-toggle" aria-pressed={dialogues} onClick={() => setDialogues(!dialogues)}>Mettre en évidence les dialogues</button>}
            <div className="tafsir-text" lang={edition.language} dir={edition.language === 'ar' ? 'rtl' : 'ltr'}>
                {text.split(/\n+/).map(line => line.trim()).filter(line => line && line !== '* *').map((line, i) => {
                    const content = formatDivineNames(line.replace(/^# /, '').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/\*([^*]+)\*/g, '$1'));
                    if (line.startsWith('# ')) return <h3 key={i}>{content}</h3>;
                    const dialogue = dialogues && (/^["«“]|:\s*["«“]|قال/u.test(line) || /^[A-Z\u0600-\u06ff][^:]+:/.test(line));
                    return <p key={i} className={dialogue ? 'dialogue-bubble' : undefined}>{content}</p>;
                })}
            </div>
            <TafsirReferences knownPassage={edition.id === 'safha_fr' ? surah + ':' + (passage?.start ?? ayah) : undefined} text={text}/>
        </> : <>
            <p>{pending ? 'La traduction française de ce passage est en préparation.' : 'Le commentaire de cette édition est indisponible.'}</p>
            {(!pending && edition.type !== 'local' || result.failed) && <button onClick={() => {setResult(undefined); setAttempt(n => n + 1);}}>Recharger le commentaire</button>}
            {onEdition && <div className="tafsir-links" aria-label="Autres éditions">
                {edition.id !== 'safha_ar' && <button onClick={() => onEdition('safha_ar')}>Lire le texte arabe</button>}
                {edition.id !== 'safha_en' && <button onClick={() => onEdition('safha_en')}>Lire l’édition anglaise</button>}
                {edition.id !== 'french_mokhtasar' && <button onClick={() => onEdition('french_mokhtasar')}>Lire Al-Mokhtasar en français</button>}
            </div>}
        </>}
        <Source edition={edition} surah={surah} ayah={ayah} file={passage?.source} review={passage?.review}/>
    </>;
}
