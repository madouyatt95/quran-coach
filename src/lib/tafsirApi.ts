import { packedResponse } from "./listeningOffline";
// Tafsir API integration using Quran.com API
// Documentation: https://api-docs.quran.foundation

const API_BASE = 'https://api.qurancdn.com/api/v4';

// Available French tafsirs and high-quality translations
export const AVAILABLE_TAFSIRS = [
    { id: 'safha_fr', name: 'Ibn Kathîr · traduction française en cours', nameAr: 'تفسير ابن كثير', language: 'fr', type: 'safha' },
    { id: 'safha_ar', name: 'Ibn Kathîr · texte arabe', nameAr: 'تفسير ابن كثير', language: 'ar', type: 'safha' },
    { id: 'safha_en', name: 'Ibn Kathîr · édition anglaise Safha', nameAr: 'تفسير ابن كثير', language: 'en', type: 'safha' },
    { id: 'french_mokhtasar', name: 'Mokhtasar (Exégèse Simplifiée)', nameAr: 'المختصر في التفسير', language: 'fr', type: 'quranenc' },
    { id: 'french_rashid', name: 'Rachid Maach · traduction annotée', nameAr: 'راشد معاش', language: 'fr', type: 'quranenc' },
    { id: 'french_montada', name: 'Montada · traduction annotée', nameAr: 'المنتدى الإسلامي', language: 'fr', type: 'quranenc' },
    { id: 'french_ibnkathir_local', name: 'Ibn Kathîr · résumés français (sélection)', nameAr: 'ابن كثير (محلي)', language: 'fr', type: 'local' },
    { id: 169, name: 'Ibn Kathir (English)', nameAr: 'ابن كثير', language: 'en', type: 'quran' },
    { id: 16, name: 'Asbab Al-Nuzul (Arabe)', nameAr: 'أسباب النزول للواحدي', language: 'ar', type: 'quran' },
];

// Keep paragraph boundaries and decode common typographic entities before rendering as React text.
export function tafsirPlainText(text: string) {
    return text.replace(/<\/(?:p|div)>|<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, '')
        .replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
        .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\\n/g, '\n');
}

export interface TafsirInfo {
    id: number;
    name: string;
    author_name: string;
    language_name: string;
}

export interface TafsirContent {
    resource_id: number;
    text: string;
    verse_key: string;
    language_id: number;
    resource_name: string;
    passage?: { start: number; end: number; source: string; review?: 'local-models' };
}

export interface TafsirResponse {
    tafsir: TafsirContent;
}

// Fetch available tafsirs
export async function fetchAvailableTafsirs(): Promise<TafsirInfo[]> {
    try {
        const response = await fetch(`${API_BASE}/resources/tafsirs`);
        if (!response.ok) throw new Error('Failed to fetch tafsirs');
        const data = await response.json();
        return data.tafsirs;
    } catch (error) {
        console.error('Error fetching available tafsirs:', error);
        return [];
    }
}

// Fetch tafsir for a specific verse
export async function fetchTafsir(
    tafsirId: number | string,
    surah: number,
    ayah: number,
    signal?: AbortSignal
): Promise<TafsirContent | null> {
    const edition = AVAILABLE_TAFSIRS.find(item => item.id === tafsirId);
    if (edition?.type === 'safha') {
        const response = await fetch(`/tafsirs/safha/${surah}.${edition.language}.json`, {signal});
        if (!response.ok) throw new Error('Impossible de charger cette sourate.');
        const data: {source: string; blocks: {start: number; end: number; text: string; review?: 'local-models'}[]} = await response.json();
        const block = data.blocks.find(item => item.start <= ayah && ayah <= item.end);
        if (!block) return null;
        return {
            resource_id: 0, resource_name: edition.name, language_id: 0, verse_key: `${surah}:${ayah}`,
            text: block.text, passage: {start: block.start, end: block.end, source: data.source, ...(edition.id === 'safha_fr' && block.review === 'local-models' ? {review: block.review} : {})}
        };
    }
    // If it's a QuranEnc resource
    if (typeof tafsirId === 'string' && tafsirId.startsWith('french_')) {
        if (tafsirId === 'french_ibnkathir_local') {
            return fetchLocalTafsir(tafsirId, surah, ayah, signal);
        }
        return fetchFrenchTafsir(tafsirId, surah, ayah, signal);
    }

    try {
        const verseKey = `${surah}:${ayah}`;
        const response = await fetch(
            `${API_BASE}/tafsirs/${tafsirId}/by_ayah/${verseKey}`, {signal}
        );

        if (!response.ok) {
            throw new Error(`Failed to fetch tafsir: ${response.status}`);
        }

        const data: TafsirResponse = await response.json();
        return data.tafsir;
    } catch (error) {
        if (!signal?.aborted) console.error('Error fetching tafsir:', error);
        return null;
    }
}

async function fetchLocalTafsir(
    resourceId: string,
    surah: number,
    ayah: number,
    signal?: AbortSignal
): Promise<TafsirContent | null> {
    try {
        // Local JSON files are stored in /public/tafsirs/{resourceId}.json
        // Format: { "1:1": "Text...", "1:2": "Text...", ... }
        const response = await fetch(`/tafsirs/${resourceId}.json`, {signal});
        if (!response.ok) throw new Error('Local tafsir file not found');

        const data = await response.json();
        const verseKey = `${surah}:${ayah}`;
        const text = data[verseKey];

        if (!text) return null;

        return {
            resource_id: 0,
            text: text,
            verse_key: verseKey,
            language_id: 0,
            resource_name: 'Ibn Kathir (Français)'
        };
    } catch (error) {
        if (!signal?.aborted) console.error('Error fetching local tafsir:', error);
        return null;
    }
}

// Fetch French "Tafsir" (Translation + Footnotes) from QuranEnc
async function fetchFrenchTafsir(
    resourceId: string,
    surah: number,
    ayah: number,
    signal?: AbortSignal
): Promise<TafsirContent | null> {
    try {
        const timeout = AbortSignal.timeout(10000);

        // QuranEnc API: https://quranenc.com/api/v1/translation/aya/{resource_id}/{sura_number}/{aya_number}
        const url = `https://quranenc.com/api/v1/translation/aya/${resourceId}/${surah}/${ayah}`;
        const response = await packedResponse(url) || await fetch(url, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });

        if (!response.ok) throw new Error('Failed to fetch from QuranEnc');

        const data = await response.json();
        const result = data.result;

        if (!result) return null;

        // We combine translation and footnotes for a complete explanation
        const fullText = result.footnotes
            ? `${result.translation}\n\nNotes :\n${result.footnotes}`
            : result.translation;

        const resourceNames: Record<string, string> = {
            'french_rashid': 'Rashid Maash',
            'french_montada': 'Montada Islamic',
            'french_mokhtasar': 'Mokhtasar (Exégèse Simplifiée)'
        };

        return {
            resource_id: 0,
            text: fullText,
            verse_key: `${surah}:${ayah}`,
            language_id: 0,
            resource_name: resourceNames[resourceId] || 'Exégèse Française'
        };
    } catch (error) {
        if (!signal?.aborted) console.error('Error fetching French tafsir:', error);
        return null;
    }
}

// Fetch verse text for display
export async function fetchVerseText(
    surah: number,
    ayah: number,
    signal?: AbortSignal
): Promise<{ arabic: string; translation: string } | null> {
    try {
        const verseKey = `${surah}:${ayah}`;
        const response = await fetch(
            `${API_BASE}/verses/by_key/${verseKey}?translations=136&fields=text_uthmani`, {signal}
        );

        if (!response.ok) throw new Error('Failed to fetch verse');

        const data = await response.json();
        const verse = data.verse;

        return {
            arabic: verse.text_uthmani || '',
            translation: verse.translations?.[0]?.text || '',
        };
    } catch (error) {
        if (!signal?.aborted) console.error('Error fetching verse:', error);
        return null;
    }
}
