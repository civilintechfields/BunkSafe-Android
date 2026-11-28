import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      // 'prompt' = a new SW installs in the background and WAITS until the user taps "Update now".
      registerType: 'prompt',
      injectRegister: false,            // we register manually via useRegisterSW (see src/lib/pwa.tsx)
      // injectManifest = we own the service worker (src/sw.ts) so it can also show notifications.
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      manifest: false,                  // keep using public/site.webmanifest
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,svg,png,ico,webmanifest,woff2}'],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
      },
      devOptions: { enabled: false },   // test the SW with `npm run build && npm run preview`
    }),
  ],
});
