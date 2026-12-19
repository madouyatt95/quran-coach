import { mkdir, readFile, writeFile, copyFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';

const sdk = 'node_modules/@tilawa/hifdh-v2';
const root = 'public/tilawa/v2';
const { tiers } = JSON.parse(await readFile(sdk + '/dist/models-v2.json', 'utf8'));
const lite = tiers.find(tier => tier.tier === 'lite');
const target = path.join(root, lite.base, lite.manifest.file);
await mkdir(path.dirname(target), { recursive: true });
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const existing = await readFile(target).catch(() => null);
if (!existing || sha(existing) !== lite.sha256) {
  const response = await fetch('https://tilawa.dev/v2/' + lite.base + lite.manifest.file, { signal: AbortSignal.timeout(180000) });
  if (!response.ok) throw new Error('Tilawa Lite HTTP ' + response.status);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (sha(bytes) !== lite.sha256) throw new Error('Tilawa Lite: empreinte incorrecte');
  await writeFile(target, bytes);
}
await mkdir(root + '/reference', { recursive: true });
await copyFile(sdk + '/assets/ref-v3.json', root + '/reference/ref-v3.json');
const { ayahs } = JSON.parse(await readFile(sdk + '/assets/ref-v3.json', 'utf8'));
for (let surah = 1; surah <= 114; surah++) {
  await writeFile(root + '/reference/surah-' + surah + '.json', JSON.stringify(ayahs.filter(a => a.s === surah).map(a => a.w)));
}
for (const name of ['NOTICE.md', 'LICENSE']) await copyFile(sdk + '/' + name, root + '/' + name);
const ort = JSON.parse(await readFile('node_modules/onnxruntime-web/package.json', 'utf8'));
const runtime = root + '/runtime/' + ort.version;
await mkdir(runtime, { recursive: true });
for (const ext of ['mjs', 'wasm']) {
  const file = 'ort-wasm-simd-threaded.' + ext;
  await copyFile('node_modules/onnxruntime-web/dist/' + file, runtime + '/' + file);
}

// Keep the previous tracker intact. Both the Swift host and web worker
// read the exact registry keys, so a Capacitor copy needs only one bundle.
const v5 = 'node_modules/@tilawa/hifdh-v5';
const out = 'public/tilawa/v5';
const registry = JSON.parse(await readFile(v5 + '/dist/models-v3.json', 'utf8'));
for (const model of [registry.tiers.find(t => t.tier === 'lite'), registry.verifier]) {
  const file = model.manifest?.file ?? model.file;
  const key = model.id + '@' + model.version + '/' + file;
  const dest = path.join(out, key);
  const cache = process.env.TILAWA_CACHE_DIR;
  let bytes = await readFile(dest).catch(() => null);
  if ((!bytes || sha(bytes) !== model.sha256) && cache) {
    bytes = await readFile(path.join(cache, key)).catch(() => null);
  }
  if (!bytes || sha(bytes) !== model.sha256) {
    const url = 'https://tilawa.dev/v3/' + model.base + file;
    const response = await fetch(url, { signal: AbortSignal.timeout(180000) });
    if (!response.ok) throw Error(model.id + ': HTTP ' + response.status);
    bytes = Buffer.from(await response.arrayBuffer());
  }
  if (bytes.length !== model.bytes || sha(bytes) !== model.sha256) throw Error('Modèle Tilawa invalide : ' + model.id);
  await mkdir(path.dirname(dest), { recursive: true });
  await writeFile(dest, bytes);
}
await mkdir(out + '/reference', { recursive: true });
const reference = await readFile(v5 + '/assets/ref-v3.json');
if (sha(reference) !== '9e9cdfa8e6cf394306b0980d9a0db33040aa187fbb1ad2c797271eaf555ed077') throw Error('Référence Tilawa V5 invalide');
await writeFile(out + '/reference/ref-v3.json', reference);
for (const name of ['NOTICE.md', 'LICENSE']) await copyFile(v5 + '/' + name, out + '/' + name);
await copyFile('public/tilawa/v1/NPL-1.2.txt', out + '/NPL-1.2.txt');
