// Copy the onnxruntime-web WASM binaries and loader modules into public/ort so
// the browser loads them from the same origin (no external CDN request).
import { cpSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const dist = join(root, 'node_modules', 'onnxruntime-web', 'dist');
const target = join(root, 'public', 'ort');

if (!existsSync(dist)) {
  console.warn('[copy-ort] onnxruntime-web is not installed; skipping assets.');
  process.exit(0);
}

mkdirSync(target, { recursive: true });

const assets = readdirSync(dist).filter((name) => /^ort-wasm-.*\.(mjs|wasm)$/.test(name));
if (assets.length === 0) {
  console.warn('[copy-ort] No WASM assets found in onnxruntime-web/dist.');
  process.exit(0);
}

for (const name of assets) {
  cpSync(join(dist, name), join(target, name));
}

console.log(`[copy-ort] Copied ${assets.length} assets to public/ort.`);
