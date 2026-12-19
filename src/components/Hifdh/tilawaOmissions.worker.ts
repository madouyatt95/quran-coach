import { MODEL_REGISTRY, REFERENCE, type TilawaSession } from '@tilawa/hifdh-v5';
import { createTilawa } from '@tilawa/hifdh-v5/web';
import type { OmissionInput, OmissionOutput } from './tilawaOmissions';

const base = new URL('/tilawa/v5/', self.location.origin);
const counts = new Map<number, number>();
const files = new Map([[REFERENCE.path, REFERENCE]]);
const lite = MODEL_REGISTRY.tiers.find(t => t.tier === 'lite')!;
files.set(lite.id + '@' + lite.version + '/' + lite.manifest.file, { ...lite, path: lite.manifest.file });
const verifier = MODEL_REGISTRY.verifier!;
files.set(verifier.id + '@' + verifier.version + '/' + verifier.file, { ...verifier, path: verifier.file });

// The SDK trusts cached bytes. Check the same manifest as the iOS bundle
// before handing any model, including a cached response, to the runtime.
async function get(key: string) {
    const file = files.get(key);
    if (!file) throw Error('Unknown asset');
    const res = await fetch(new URL(key, base), { redirect: 'error' });
    if (!res.ok) throw Error('Missing model');
    const bytes = await res.arrayBuffer();
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    const hex = Array.from(hash, b => b.toString(16).padStart(2, '0')).join('');
    if (hex !== file.sha256 || bytes.byteLength !== file.bytes) throw Error('Invalid model');
    if (key === REFERENCE.path) {
        const { ayahs } = JSON.parse(new TextDecoder().decode(bytes));
        for (const row of ayahs) counts.set(row.s * 1000 + row.a, row.w.length);
    }
    return new Uint8Array(bytes);
}

const engine = createTilawa({
    tier: 'lite', providers: ['wasm'], threads: 1, telemetry: false,
    assetBase: base.href,
    wasmPaths: new URL('/tilawa/v2/runtime/1.24.2/', base).href,
    storage: { get, keys: async () => [], delete: async () => {}, put: async () => {} },
});
let active = 0;
let session: TilawaSession | undefined;
const emit = (event: OmissionOutput) => self.postMessage(event);
void engine.catch(() => emit({ type: 'failed', take: active }));
self.onmessage = ({ data }: MessageEvent<OmissionInput>) => {
    const { take } = data;
    if (data.type === 'start') {
        session?.dispose();
        session = undefined;
        active = take;
        void engine.then(model => {
            if (active !== take) return;
            if (!model.model.wordVerifier) throw Error('Missing verifier');
            session = model.startMemorization(data.passage, { confirm: { after: 'next-word' } });
            session.subscribe(event => {
                if (active !== take || event.type !== 'checker') return;
                const { surah, ayah } = event.location;
                emit({ type: 'finding', take, event, count: counts.get(surah * 1000 + ayah) ?? 0 });
            });
            emit({ type: 'ready', take });
        }).catch(() => { if (active === take) emit({ type: 'failed', take }); });
    } else if (active === take && data.type === 'stop') {
        active = 0;
        session?.dispose();
        session = undefined;
    } else if (active === take && data.type === 'audio' && session) {
        void session.pushAudio(data.pcm, data.rate).then(() => {
            if (active === take) emit({ type: 'consumed', take, seconds: data.pcm.length / data.rate });
        }).catch(() => { if (active === take) emit({ type: 'failed', take }); });
    }
};
