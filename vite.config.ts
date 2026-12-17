import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import basicSsl from '@vitejs/plugin-basic-ssl';
import tailwindcss from '@tailwindcss/vite';

// HTTPS + LAN exposure so iPhone / Android can open https://<LAN-IP>:5173
// (camera, motion sensors and WebGPU all require a secure context).
export default defineConfig({
  plugins: [react(), tailwindcss(), basicSsl()],
  resolve: {
    // Three.js addons (e.g. GLTFLoader) import from bare 'three'. Point that
    // at the WebGPU build so the app ships exactly one Three.js build and
    // never mixes 'three' with 'three/webgpu' (CLAUDE.md rule).
    alias: [{ find: /^three$/, replacement: 'three/webgpu' }],
  },
  server: {
    host: true,
    port: 5173,
  },
  preview: {
    host: true,
    port: 4173,
  },
  build: {
    target: 'es2022',
  },
});
