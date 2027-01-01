import { defineConfig } from 'vite';
import { resolve } from 'path';

export default defineConfig({
  // Chemin relatif pour fonctionner aussi bien sur <user>.github.io/les-inlogiques/
  // que sur un domaine personnalisé à la racine (/).
  base: './',
  server: {
    port: 5173,
    open: false
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // IMPORTANT : seul index.html est compilé pour la production.
    // admin.html reste strictement local et n'est jamais inclus dans dist/.
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html')
      }
    }
  }
});
