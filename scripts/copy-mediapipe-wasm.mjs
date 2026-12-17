// Copies the MediaPipe WASM runtime that matches the installed
// @mediapipe/tasks-vision version into public/, so JS and WASM can never drift
// apart and the app works without a CDN. Runs automatically before dev/build.
import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const src = resolve(root, 'node_modules/@mediapipe/tasks-vision/wasm');
const dest = resolve(root, 'public/mediapipe/wasm');

if (!existsSync(src)) {
  console.error('[copy-mediapipe-wasm] Missing', src, '- run npm install first.');
  process.exit(1);
}
mkdirSync(dest, { recursive: true });
cpSync(src, dest, { recursive: true });
console.log('[copy-mediapipe-wasm] Copied MediaPipe WASM to public/mediapipe/wasm');
