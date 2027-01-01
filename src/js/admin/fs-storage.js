/**
 * Sauvegarde locale réelle via la File System Access API
 * + mémorisation du handle de dossier dans IndexedDB (reconnexion en 1 clic)
 * + mode de secours (téléchargement JSON & images) si le navigateur n'est pas compatible.
 */

const DB_NAME = 'les-inlogiques-admin-db';
const STORE_NAME = 'handles';
const HANDLE_KEY = 'project-root';

export function isFileSystemAccessSupported() {
  return (
    typeof window !== 'undefined' &&
    window.isSecureContext &&
    typeof window.showDirectoryPicker === 'function'
  );
}

function openHandlesDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveStoredDirectoryHandle(handle) {
  try {
    const db = await openHandlesDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(handle, HANDLE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // IndexedDB optionnel
  }
}

export async function getStoredDirectoryHandle() {
  try {
    const db = await openHandlesDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(HANDLE_KEY);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function verifyPermission(dirHandle, readWrite = true) {
  const opts = { mode: readWrite ? 'readwrite' : 'read' };
  if ((await dirHandle.queryPermission(opts)) === 'granted') {
    return true;
  }
  if ((await dirHandle.requestPermission(opts)) === 'granted') {
    return true;
  }
  return false;
}

export async function pickProjectDirectory() {
  if (!isFileSystemAccessSupported()) {
    throw new Error('La File System Access API n’est pas disponible sur ce navigateur.');
  }
  const handle = await window.showDirectoryPicker({
    id: 'les-inlogiques-root',
    mode: 'readwrite'
  });
  await saveStoredDirectoryHandle(handle);
  return handle;
}

async function getSubDirectory(rootHandle, segments, create = false) {
  let current = rootHandle;
  for (const seg of segments) {
    current = await current.getDirectoryHandle(seg, { create });
  }
  return current;
}

/**
 * Lit public/data/content.json directement depuis le dossier projet sélectionné
 */
export async function readContentJsonFromDisk(rootHandle) {
  const dataDir = await getSubDirectory(rootHandle, ['public', 'data'], false);
  const fileHandle = await dataDir.getFileHandle('content.json', { create: false });
  const file = await fileHandle.getFile();
  const text = await file.text();
  return JSON.parse(text);
}

/**
 * Écrit public/data/content.json ET toutes les images WebP en attente dans public/assets/images/
 * Ne renvoie jamais ok: true si une écriture a échoué.
 */
export async function saveProjectToDisk(rootHandle, data, pendingImagesMap) {
  const hasPermission = await verifyPermission(rootHandle, true);
  if (!hasPermission) {
    throw new Error("Permission d'écriture refusée pour ce dossier.");
  }

  // 1. Écrire les nouvelles images dans public/assets/images/
  const writtenImages = [];
  if (pendingImagesMap && pendingImagesMap.size > 0) {
    const imgDir = await getSubDirectory(rootHandle, ['public', 'assets', 'images'], true);
    for (const [relativePath, blob] of pendingImagesMap.entries()) {
      const fileName = relativePath.split('/').pop();
      const fileHandle = await imgDir.getFileHandle(fileName, { create: true });
      const writable = await fileHandle.createWritable();
      await writable.write(blob);
      await writable.close();
      writtenImages.push(relativePath);
    }
  }

  // 2. Écrire public/data/content.json ET public/data/content.js (pour l'ouverture directe en file://)
  const jsonText = JSON.stringify(data, null, 2) + '\n';
  const jsText = `// Généré automatiquement par Les Inlogiques — permet l'ouverture directe sans serveur (file://)\nwindow.__LES_INLOGIQUES_DATA__ = ${jsonText.trimEnd()};\n`;

  const dataDir = await getSubDirectory(rootHandle, ['public', 'data'], true);

  const jsonHandle = await dataDir.getFileHandle('content.json', { create: true });
  const writableJson = await jsonHandle.createWritable();
  await writableJson.write(jsonText);
  await writableJson.close();

  const jsHandle = await dataDir.getFileHandle('content.js', { create: true });
  const writableJs = await jsHandle.createWritable();
  await writableJs.write(jsText);
  await writableJs.close();

  return { ok: true, writtenImages };
}

/**
 * Mode de secours pour les navigateurs sans File System Access API (ou ouverture en file://)
 */
export function downloadFallbackFiles(data, pendingImagesMap) {
  const jsonText = JSON.stringify(data, null, 2) + '\n';
  const jsText = `// Généré automatiquement par Les Inlogiques — permet l'ouverture directe sans serveur (file://)\nwindow.__LES_INLOGIQUES_DATA__ = ${jsonText.trimEnd()};\n`;

  triggerDownload(new Blob([jsonText], { type: 'application/json' }), 'content.json');
  triggerDownload(new Blob([jsText], { type: 'application/javascript' }), 'content.js');

  if (pendingImagesMap && pendingImagesMap.size > 0) {
    for (const [relativePath, blob] of pendingImagesMap.entries()) {
      const fileName = relativePath.split('/').pop();
      triggerDownload(blob, fileName);
    }
  }
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
