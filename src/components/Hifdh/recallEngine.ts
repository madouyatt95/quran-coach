import { cacheStorage, createTilawa } from '@tilawa/hifdh-v2/web';
import { REFERENCE, type ReferenceAssetV3, type SessionPolicy } from '@tilawa/hifdh-v2';
import type { MemoryLevel } from './memoryEdition';
import { referenceFromWord } from './recallStart';

export const correctionPolicies: Record<MemoryLevel, SessionPolicy> = {
    off: {},
    easy: { minConfidence: .82, confirm: { after: 'delay', ms: 2800 } },
    normal: {},
    strict: { minConfidence: .6, confirm: { after: 'next-word' }, countSelfCorrections: true },
};

async function loadRecallReference(signal: AbortSignal): Promise<ReferenceAssetV3> {
    const storage = typeof caches !== 'undefined' ? cacheStorage() : undefined;
    let bytes = await storage?.get(REFERENCE.path).catch(() => null);
    signal.throwIfAborted();
    if (bytes?.byteLength !== REFERENCE.bytes) {
        const response = await fetch('/tilawa/v2/' + REFERENCE.path, { signal });
        if (!response.ok) throw Error('Référence vocale indisponible.');
        const data = await response.arrayBuffer();
        if (data.byteLength !== REFERENCE.bytes) throw Error('Référence vocale incomplète.');
        if (crypto.subtle) {
            const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
            const actual = Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('');
            if (actual !== REFERENCE.sha256) throw Error('Référence vocale invalide.');
        }
        signal.throwIfAborted();
        bytes = new Uint8Array(data);
        void storage?.put(REFERENCE.path, bytes).catch(() => undefined);
    }
    return JSON.parse(new TextDecoder().decode(bytes)) as ReferenceAssetV3;
}

export async function createRecallEngine(surah: number, from: number, to: number, word: number | undefined, signal: AbortSignal,
    onProgress?: NonNullable<Parameters<typeof createTilawa>[0]>['onProgress']) {
    const reference = word === undefined ? undefined : referenceFromWord(await loadRecallReference(signal), surah, from, to, word);
    signal.throwIfAborted();
    return createTilawa({
        tier: 'lite', threads: 1, signal, reference, onProgress,
        assetBase: new URL('/tilawa/v2/', location.href).href,
        wasmPaths: new URL('/tilawa/v2/runtime/1.24.2/', location.href).href,
    });
}
