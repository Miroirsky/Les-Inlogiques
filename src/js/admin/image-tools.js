/**
 * Outils image pour l'éditeur administrateur :
 * - Conversion légère en WebP + redimensionnement max via Canvas
 * - Nommage propre basé sur le slug sans écraser d'autres fichiers
 * - Extraction automatique de la couleur d'accent vibrante depuis l'image
 */

export function slugify(text) {
  return String(text || 'item')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'pepite';
}

function loadImageFromFile(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Impossible de lire ce fichier image."));
    };
    img.src = url;
  });
}

function rgbToHex(r, g, b) {
  return (
    '#' +
    [r, g, b]
      .map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

/**
 * Extrait une couleur d'accent lumineuse et saturée depuis un élément HTMLImageElement
 */
export function extractAccentFromImage(img) {
  const sampleSize = 48;
  const canvas = document.createElement('canvas');
  canvas.width = sampleSize;
  canvas.height = sampleSize;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, sampleSize, sampleSize);
  const { data } = ctx.getImageData(0, 0, sampleSize, sampleSize);

  let bestScore = -1;
  let bestRgb = [224, 122, 95];

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const a = data[i + 3];
    if (a < 180) continue;

    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const lum = (max + min) / 2 / 255;
    const sat = max === min ? 0 : (max - min) / (255 - Math.abs(max + min - 255));

    // Privilégie les couleurs vibrantes et lisibles sur fond anthracite sombre
    if (lum < 0.25 || lum > 0.85) continue;
    const score = sat * 2.2 + (1 - Math.abs(lum - 0.58));
    if (score > bestScore) {
      bestScore = score;
      bestRgb = [r, g, b];
    }
  }

  return rgbToHex(bestRgb[0], bestRgb[1], bestRgb[2]);
}

/**
 * Convertit et redimensionne une image locale en WebP optimisé
 */
export async function processDroppedImage(file, baseSlug, maxWidth = 1400, quality = 0.86) {
  const img = await loadImageFromFile(file);
  const accentColor = extractAccentFromImage(img);

  const scale = img.width > maxWidth ? maxWidth / img.width : 1;
  const targetW = Math.max(1, Math.round(img.width * scale));
  const targetH = Math.max(1, Math.round(img.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0, targetW, targetH);

  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Échec de la conversion WebP.'))),
      'image/webp',
      quality
    );
  });

  // Aperçu WebP compact (max 720px) permettant la publication Cloud immédiate si aucun dossier local n'est lié
  const cloudScale = img.width > 720 ? 720 / img.width : 1;
  const cloudCanvas = document.createElement('canvas');
  cloudCanvas.width = Math.max(1, Math.round(img.width * cloudScale));
  cloudCanvas.height = Math.max(1, Math.round(img.height * cloudScale));
  cloudCanvas.getContext('2d').drawImage(img, 0, 0, cloudCanvas.width, cloudCanvas.height);
  const compactDataUrl = cloudCanvas.toDataURL('image/webp', 0.72);

  const uniqueSuffix = Date.now().toString(36).slice(-4);
  const filename = `${slugify(baseSlug)}-${uniqueSuffix}.webp`;
  const relativePath = `assets/images/${filename}`;
  const previewUrl = URL.createObjectURL(blob);

  return {
    blob,
    filename,
    relativePath,
    previewUrl,
    compactDataUrl,
    accentColor,
    width: targetW,
    height: targetH
  };
}
