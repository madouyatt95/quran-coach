import chapters from './interactiveMushaf/chapters.json';

export interface VerseReference {
    surah: number;
    ayah: number;
    end: number;
}

export function referenceKey(ref: VerseReference) {
    return ref.surah + ':' + ref.ayah + (ref.end === ref.ayah ? '' : '–' + ref.end);
}

export function westernDigits(text: string) {
    return text.replace(/[٠-٩۰-۹]/g, digit => String(digit.charCodeAt(0) - (digit >= '۰' ? 0x6f0 : 0x660)));
}

function fold(text: string) {
    return westernDigits(text.normalize('NFKD').replace(/\p{M}/gu, '').replace(/ٱ/g, 'ا').toLowerCase());
}

function chapterKey(name: string) {
    return fold(name).replace(/^(?:surat|surah|sourate|سورة)\s+/u, '').replace(/[^\p{L}]/gu, '');
}

const chapterNames = new Map<string, number>();
for (const chapter of chapters) {
    for (const name of [chapter.name, chapter.latin]) chapterNames.set(chapterKey(name), chapter.id);
}
const aliases: Record<string, number> = {
    'Al-Fatiha': 1, 'Aal Imran': 3, 'Al Imran': 3, 'Al-Anbiya': 21, 'Ash-Shura': 42,
    'Adh-Dhariyat': 51, 'Al-Mujadalah': 58, 'As-Saff': 61, 'Ad-Duha': 93,
    'Al-Inshirah': 94, 'Al-Zalzalah': 99, 'Al-Lahab': 111
};
for (const [name, id] of Object.entries(aliases)) chapterNames.set(chapterKey(name), id);

export function citedVerses(text: string): VerseReference[] {
    const found = new Map<string, VerseReference>();
    const normalized = fold(text);
    function add(surah: number, parts: string) {
        const chapter = chapters[surah - 1];
        if (!chapter) return;
        for (const part of parts.split(/[,،]/)) {
            const [ayah, end = ayah] = part.trim().split(/\s*[-–—]\s*/).map(Number);
            if (ayah < 1 || end < ayah || end > chapter.count) continue;
            const ref = {surah, ayah, end};
            found.set(referenceKey(ref), ref);
        }
    }
    // A bare number pair can also be a hadith volume and page. Require a Quran label or a named chapter.
    for (const match of normalized.matchAll(/(?:\b(?:coran|qur['’ʾ]?an)|القران)\s*[,،]?\s*(\d{1,3})\s*:\s*(\d+(?:\s*[-–—]\s*\d+)?)(?![\d:])/gu)) {
        add(+match[1], match[2]);
    }
    const named = /(?:\[|\()\s*([\p{L}\p{M}’'ʾʿʻ .-]{1,48}?)(?:\s+(\d{1,3}))?\s*:\s*(\d+(?:\s*[-–—]\s*\d+)?(?:\s*[,،]\s*\d+(?:\s*[-–—]\s*\d+)?)*)\s*(?:\]|\))/gu;
    for (const [, name, number, parts] of normalized.matchAll(named)) {
        const surah = chapterNames.get(chapterKey(name.trim()));
        if (surah && (!number || +number === surah)) add(surah, parts);
    }
    return [...found.values()];
}

const collections = [
    {slug: 'bukhari', label: 'Al-Bukhârî', pattern: '(?:al[- ])?b(?:u|ou)khari|(?:ال)?بخاري'},
    {slug: 'muslim', label: 'Muslim', pattern: 'm(?:u|ou)slim|مسلم'},
    {slug: 'abudawud', label: 'Abû Dâwûd', pattern: 'ab(?:u|ou)[ -]da(?:w|ou)(?:u|ou)?d|اب[وي] داود'},
    {slug: 'tirmidhi', label: 'At-Tirmidhî', pattern: '(?:(?:al|at)[- ])?tirmidhi|(?:ال)?ترمذي'},
    {slug: 'nasai', label: 'An-Nasâ’î', pattern: "(?:(?:al|an)[- ])?nasa[’'ʾ]?i|(?:ال)?نسايي"},
    {slug: 'ibnmajah', label: 'Ibn Mâjah', pattern: 'ibn[ -]majah?|ابن ماج[هة]'}
];

export interface HadithReference {label: string; url: string; exact: boolean}

export function citedHadiths(text: string, knownPassage?: string): HadithReference[] {
    const found = new Map<string, HadithReference>();
    const normalized = fold(text);
    function add(slug: string, label: string, id?: string) {
        const url = 'https://sunnah.com/' + slug + (id ? ':' + id : '');
        found.set(url, {url, label, exact: !!id});
    }
    // These already identified reports belong to this passage only when the corresponding subject occurs.
    if (knownPassage === '1:4' && normalized.includes('roi des rois')) {
        add('bukhari', 'Al-Bukhârî 6205 · Le titre de « roi des rois »', '6205');
        add('muslim', 'Muslim 2143a · Le titre de « roi des rois »', '2143a');
    }
    if (knownPassage === '1:4' && normalized.includes('rois de la terre')) {
        add('bukhari', 'Al-Bukhârî 4812 · Les rois de la terre', '4812');
    }
    for (const {slug, label, pattern} of collections) {
        const expression = new RegExp('(?<![\\p{L}\\p{N}])(?:' + pattern + ')(?![\\p{L}\\p{N}])', 'gu');
        for (const match of normalized.matchAll(expression)) {
            const after = normalized.slice(match.index! + match[0].length, match.index! + match[0].length + 100);
            const before = normalized.slice(Math.max(0, match.index! - 100), match.index);
            const id = /^[\s,:،]*(?:(?:hadith|hadith no\.|no\.|n[°o]|#|رقم)\s*)?([1-9]\d{0,4}[a-z]?)(?![\p{L}\p{N}]|\s*[:/–-]\s*\d)/u.exec(after)?.[1];
            if (id) add(slug, label + ' ' + id, id);
            else if (/(?:rapporte|transmis|recueilli|cite|recorded|related|narrated|reported|sahih|sunan|رو[اي]|اخرج|رواه|صحيح|سنن)[^.!?\n]{0,60}$/u.test(before)
                || /^[,، ]*(?:rapporte|transmet|consigne|cite|a rapporte|recorded|narrated|reported|related|روى|في صحيحه)/u.test(after)) {
                add(slug, label);
            }
        }
    }
    return [...found.values()];
}
