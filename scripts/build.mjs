/**
 * Script de build autonome (esbuild) :
 * 1. Génère le bundle unique IIFE (app.js / app.css) pour que index.html
 *    fonctionne par simple double-clic (file://) sans serveur, tout comme sur GitHub Pages.
 * 2. Synchronise public/data/content.js depuis public/data/content.json.
 * 3. Assemble dist/ prêt à déployer sur GitHub Pages.
 */

import fs from 'node:fs';
import path from 'node:path';
import * as esbuild from 'esbuild';

const rootDir = process.cwd();
const bundlesDir = path.join(rootDir, 'public', 'assets', 'bundles');
const dataDir = path.join(rootDir, 'public', 'data');
const distDir = path.join(rootDir, 'dist');

fs.rmSync(bundlesDir, { recursive: true, force: true });
fs.mkdirSync(bundlesDir, { recursive: true });

// 1. Bundle unique du site (Mode Visiteur + Mode Éditeur authentifié)
await esbuild.build({
  entryPoints: [path.join(rootDir, 'src', 'js', 'app.js')],
  bundle: true,
  minify: true,
  format: 'iife',
  target: ['es2020'],
  outfile: path.join(bundlesDir, 'app.js')
});

// 2. Synchroniser public/data/content.js depuis public/data/content.json
const jsonPath = path.join(dataDir, 'content.json');
const jsPath = path.join(dataDir, 'content.js');
const jsonRaw = fs.readFileSync(jsonPath, 'utf8').trim();
const jsWrapper = `// Généré automatiquement par Les Inlogiques — permet l'ouverture directe sans serveur (file://)\nwindow.__LES_INLOGIQUES_DATA__ = ${jsonRaw};\n`;
fs.writeFileSync(jsPath, jsWrapper, 'utf8');

// 3. Construire dist/ pour GitHub Pages
fs.rmSync(distDir, { recursive: true, force: true });
fs.mkdirSync(distDir, { recursive: true });

function copyDir(src, dest) {
  const entries = fs.readdirSync(src, { withFileTypes: true });
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of entries) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDir(srcPath, destPath);
    else fs.copyFileSync(srcPath, destPath);
  }
}

copyDir(path.join(rootDir, 'public'), distDir);

const indexHtml = fs
  .readFileSync(path.join(rootDir, 'index.html'), 'utf8')
  .replaceAll('./public/', './');
fs.writeFileSync(path.join(distDir, 'index.html'), indexHtml, 'utf8');

console.log('✓ Bundle unique généré dans public/assets/bundles/ (app.js + app.css)');
console.log('✓ public/data/content.js synchronisé avec content.json');
console.log('✓ Build GitHub Pages généré dans dist/');
