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
