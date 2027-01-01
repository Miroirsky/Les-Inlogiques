/**
 * Gestion des données JSON, résolution des médias et algorithme de similarité
 */

export function getPublicPrefix() {
  if (typeof document !== 'undefined' && document.body?.dataset?.publicPrefix) {
    return document.body.dataset.publicPrefix;
  }
  return './';
}

export async function loadContentData() {
  const prefix = getPublicPrefix();
  const isFileProtocol = typeof window !== 'undefined' && window.location.protocol === 'file:';

  if (isFileProtocol && window.__LES_INLOGIQUES_DATA__) {
    return normalizeData(structuredClone(window.__LES_INLOGIQUES_DATA__));
  }

  try {
    const url = `${prefix}data/content.json`;
    const response = await fetch(url, { cache: 'no-cache' });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const data = await response.json();
    return normalizeData(data);
  } catch (err) {
    if (typeof window !== 'undefined' && window.__LES_INLOGIQUES_DATA__) {
      return normalizeData(structuredClone(window.__LES_INLOGIQUES_DATA__));
    }
    throw new Error(`Impossible de charger les données (${err.message})`);
  }
}

export function normalizeData(raw) {
  const site = {
    name: raw?.site?.name || 'Les Inlogiques',
    slogan: raw?.site?.slogan || 'La crème de la crème du web, sans la logique.',
    defaultAccent: raw?.site?.defaultAccent || '#E07A5F'
  };
  const moods = Array.isArray(raw?.moods) ? raw.moods : [];
  const categories = Array.isArray(raw?.categories) ? raw.categories : [];
  const items = Array.isArray(raw?.items) ? raw.items : [];
  const featuredIds = Array.isArray(raw?.featuredIds) ? raw.featuredIds : [];

  return { site, moods, categories, featuredIds, items };
}

export function getPublishedItems(data) {
  return data.items.filter((item) => item.status !== 'draft');
}

export function getCategoryById(data, categoryId) {
  return data.categories.find((c) => c.id === categoryId) || null;
}

export function getSubcategoryById(category, subcategoryId) {
  if (!category || !Array.isArray(category.subcategories)) return null;
  return category.subcategories.find((s) => s.id === subcategoryId) || null;
}

export function getFeaturedItems(data) {
  const published = getPublishedItems(data);
  const map = new Map(published.map((item) => [item.id, item]));
  const ordered = data.featuredIds.map((id) => map.get(id)).filter(Boolean);
  return ordered.length > 0 ? ordered : published.slice(0, 4);
}

export function getItemsByCategory(data, categoryId, subcategoryId = null) {
  return getPublishedItems(data).filter((item) => {
    if (item.categoryId !== categoryId) return false;
    if (subcategoryId && item.subcategoryId !== subcategoryId) return false;
    return true;
  });
}

export function getItemsByMood(data, moodId) {
  return getPublishedItems(data).filter(
    (item) => Array.isArray(item.moods) && item.moods.includes(moodId)
  );
}

/**
 * Algorithme de similarité pour suggérer des « Pépites similaires ».
 * Pondération :
 *  - +3 par tag en commun
 *  - +2.5 par humeur/style en commun
 *  - +3 si même sous-catégorie
 *  - +1.5 si même catégorie
 *  - +0.5 si même niveau de coup de cœur
 */
export function getSimilarItems(data, targetItem, limit = 3) {
  const candidates = getPublishedItems(data).filter((item) => item.id !== targetItem.id);
  const targetTags = new Set((targetItem.tags || []).map((t) => t.toLowerCase()));
  const targetMoods = new Set((targetItem.moods || []).map((m) => m.toLowerCase()));

  const scored = candidates.map((item) => {
    let score = 0;

    if (item.categoryId === targetItem.categoryId) score += 1.5;
    if (
      item.categoryId === targetItem.categoryId &&
      item.subcategoryId &&
      item.subcategoryId === targetItem.subcategoryId
    ) {
      score += 3;
    }

    for (const tag of item.tags || []) {
      if (targetTags.has(tag.toLowerCase())) score += 3;
    }

    for (const mood of item.moods || []) {
      if (targetMoods.has(mood.toLowerCase())) score += 2.5;
    }

    if (item.rating && item.rating === targetItem.rating) {
      score += 0.5;
    }

    return { item, score };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return (b.item.createdAt || '').localeCompare(a.item.createdAt || '');
  });

  return scored.slice(0, limit).map((entry) => entry.item);
}

/**
 * Résout un chemin d'image relatif (compatible GitHub Pages sous-chemin & URLs externes)
 */
export function resolveAssetUrl(src) {
  if (!src) return '';
  if (/^(https?:|data:|blob:)/i.test(src)) return src;
  const clean = src.replace(/^\.?\//, '');
  return `${getPublicPrefix()}${clean}`;
}

/**
 * Convertit une couleur hexadécimale en composantes "R, G, B" pour les variables CSS
 */
export function hexToRgbString(hex) {
  const fallback = '224, 122, 95';
  if (!hex || typeof hex !== 'string') return fallback;
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  if (!/^[0-9a-f]{6}$/i.test(full)) return fallback;
  const num = parseInt(full, 16);
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `${r}, ${g}, ${b}`;
}

/**
 * Applique la couleur d'accent dynamique sur la racine du document
 */
export function applyDynamicAccent(hex) {
  const root = document.documentElement;
  const safeHex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(hex || '') ? hex : '#E07A5F';
  root.style.setProperty('--accent', safeHex);
  root.style.setProperty('--accent-rgb', hexToRgbString(safeHex));
}

/**
 * Détecte automatiquement un lien YouTube embarquable si embedUrl n'est pas renseigné
 */
export function getEmbedUrl(item) {
  if (item.embedUrl) return item.embedUrl;
  const url = item.url || '';
  const match = url.match(
    /(?:youtube\.com\/watch\?v=|youtu\.be\/)([a-zA-Z0-9_-]{11})/
  );
  return match ? `https://www.youtube.com/embed/${match[1]}` : '';
}

export function formatDateFr(isoDate) {
  if (!isoDate) return '';
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return isoDate;
  return new Intl.DateTimeFormat('fr-FR', {
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  }).format(date);
}

export function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
