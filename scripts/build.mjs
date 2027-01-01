/**
 * Script de build autonome (esbuild) :
 * 1. Génère les bundles classiques IIFE (app.js/app.css + admin.js/admin.css)
 *    afin que index.html et admin.html fonctionnent par simple double-clic (file://) sans serveur.
 * 2. Synchronise public/data/content.js depuis public/data/content.json.
 * 3. Assemble dist/ pour GitHub Pages en excluant strictement admin.html et les bundles admin.
 */

import fs from 'node:fs';
import path from 'node:path';
import * as esbuild from 'esbuild';

const rootDir = process.cwd();
const bundlesDir = path.join(rootDir, 'public', 'assets', 'bundles');
const dataDir = path.join(rootDir, 'public', 'data');
const distDir = path.join(rootDir, 'dist');

fs.mkdirSync(bundlesDir, { recursive: true });

// 1. Bundle site public (IIFE classique -> zéro erreur CORS sur file://)
await esbuild.build({
  entryPoints: [path.join(rootDir, 'src', 'js', 'app.js')],
  bundle: true,
  minify: true,
  format: 'iife',
  target: ['es2020'],
  outfile: path.join(bundlesDir, 'app.js')
});

// 2. Bundle studio administrateur local (IIFE classique -> zéro erreur CORS sur file://)
await esbuild.build({
  entryPoints: [path.join(rootDir, 'src', 'js', 'admin', 'admin.js')],
  bundle: true,
  minify: true,
  format: 'iife',
  target: ['es2020'],
  outfile: path.join(bundlesDir, 'admin.js')
});

// 3. Synchroniser public/data/content.js depuis public/data/content.json
const jsonPath = path.join(dataDir, 'content.json');
const jsPath = path.join(dataDir, 'content.js');
const jsonRaw = fs.readFileSync(jsonPath, 'utf8').trim();
const jsWrapper = `// Généré automatiquement par Les Inlogiques — permet l'ouverture directe sans serveur (file://)\nwindow.__LES_INLOGIQUES_DATA__ = ${jsonRaw};\n`;
fs.writeFileSync(jsPath, jsWrapper, 'utf8');

// 4. Construire dist/ pour GitHub Pages (STRICTEMENT sans admin.html ni admin.*)
fs.rmSync(distDir, { recursive: true, force: true });
fs.mkdirSync(distDir, { recursive: true });

function copyFiltered(src, dest) {
  const entries = fs.readdirSync(src, { withFileTypes: true });
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of entries) {
    if (entry.name.startsWith('admin.')) continue; // Ne jamais inclure les bundles admin dans dist/
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyFiltered(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

copyFiltered(path.join(rootDir, 'public'), distDir);

const indexHtml = fs
  .readFileSync(path.join(rootDir, 'index.html'), 'utf8')
  .replaceAll('./public/', './');
fs.writeFileSync(path.join(distDir, 'index.html'), indexHtml, 'utf8');

console.log('✓ Bundles autonomes (file://) générés dans public/assets/bundles/');
console.log('✓ public/data/content.js synchronisé avec content.json');
console.log('✓ Build public GitHub Pages généré dans dist/ (sans admin)');
