/**
 * Moteur de recommandation intelligent 100 % local (localStorage).
 * Objectif : personnaliser l'ordre d'affichage des pépites pour chaque visiteur
 * sans jamais consommer de requêtes serveur pendant la navigation.
 *
 * Signaux appris :
 *  - Clic effectif sur « Ouvrir la pépite » (signal fort + rotation fraîcheur)
 *  - Note attribuée (4-5★ booste ce style ; 1-2★ pénalise ce style)
 *  - Ajout à « Ma Liste » (favoris)
 *  - Tags-réactions rapides cliqués (Addictif, Génial, WTF, Utile)
 */

const STORAGE_KEY = 'inlogiques_rec_profile_v2';
const SESSION_SEED_KEY = 'inlogiques_session_seed_v2';

function createEmptyProfile() {
  return {
    opened: {}, // { [itemId]: { count, lastAt } }
    tagWeights: {},
    catWeights: {},
    subWeights: {},
    moodWeights: {},
    ratings: {}, // miroir local { [itemId]: 1..5 }
    reactions: {}, // miroir local { [itemId]: ['addictif', ...] }
    favorites: [], // miroir local ['infinite-craft', ...]
    interactionCount: 0
  };
}

let profile = loadProfile();
const sessionSeed = getOrCreateSessionSeed();

function loadProfile() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createEmptyProfile();
    return { ...createEmptyProfile(), ...JSON.parse(raw) };
  } catch {
    return createEmptyProfile();
  }
}

function saveProfile() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // Ignore quota errors
  }
}

function getOrCreateSessionSeed() {
  try {
    let s = sessionStorage.getItem(SESSION_SEED_KEY);
    if (!s) {
      s = String(Math.floor(Math.random() * 1000000));
      sessionStorage.setItem(SESSION_SEED_KEY, s);
    }
    return Number(s);
  } catch {
    return 421337;
  }
}

/**
 * Hasard déterministe par session + itemId (0..1) pour ne jamais faire sauter
 * les cartes pendant la session tout en renouvelant la découverte à chaque visite.
 */
function seededJitter(itemId) {
  let h = sessionSeed ^ 2166136261;
  const str = String(itemId || '');
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 1000) / 1000;
}

function applyItemWeights(item, delta) {
  if (!item || !delta) return;
  for (const tag of item.tags || []) {
    const k = tag.toLowerCase();
    profile.tagWeights[k] = (profile.tagWeights[k] || 0) + delta;
  }
  if (item.categoryId) {
    profile.catWeights[item.categoryId] =
      (profile.catWeights[item.categoryId] || 0) + delta * 0.65;
  }
  if (item.subcategoryId) {
    profile.subWeights[item.subcategoryId] =
      (profile.subWeights[item.subcategoryId] || 0) + delta * 0.85;
  }
  for (const mood of item.moods || []) {
    profile.moodWeights[mood] = (profile.moodWeights[mood] || 0) + delta * 0.7;
  }
}

/**
 * Signal 1 : Clic effectif sur « Ouvrir la pépite »
 */
export function recordItemOpened(item) {
  if (!item) return;
  const prev = profile.opened[item.id] || { count: 0, lastAt: 0 };
  profile.opened[item.id] = {
    count: prev.count + 1,
    lastAt: Date.now()
  };
  // On renforce l'affinité surtout lors des premières ouvertures pour éviter l'emballement
  const factor = prev.count === 0 ? 3 : prev.count === 1 ? 1.5 : 0.5;
  applyItemWeights(item, factor);
  profile.interactionCount += 1;
  saveProfile();
}

/**
 * Signal 2 : Note 1..5★ attribuée par l'utilisateur
 */
export function recordItemRatingSignal(item, newStars, prevStars = 0) {
  if (!item) return;
  if (prevStars) {
    const oldDelta = prevStars >= 4 ? (prevStars - 3) * 2.5 : prevStars <= 2 ? -(3 - prevStars) * 3 : 0;
    applyItemWeights(item, -oldDelta);
  }
  const newDelta = newStars >= 4 ? (newStars - 3) * 2.5 : newStars <= 2 ? -(3 - newStars) * 3 : 0;
  applyItemWeights(item, newDelta);
  profile.ratings[item.id] = newStars;
  profile.interactionCount += 1;
  saveProfile();
}

/**
 * Signal 3 : Ajout / retrait de « Ma Liste » (favoris)
 */
export function toggleLocalFavorite(item, forceState = null) {
  if (!item) return false;
  const set = new Set(profile.favorites || []);
  const exists = set.has(item.id);
  const nextState = forceState !== null ? forceState : !exists;

  if (nextState && !exists) {
    set.add(item.id);
    applyItemWeights(item, 3.5);
    profile.interactionCount += 1;
  } else if (!nextState && exists) {
    set.delete(item.id);
    applyItemWeights(item, -3.5);
  }
  profile.favorites = [...set];
  saveProfile();
  return nextState;
}

/**
 * Signal 4 : Tag-réaction rapide (« addictif », « genial », « wtf », « utile »)
 */
export function recordReactionSignal(item, reactionId, added) {
  if (!item) return;
  const set = new Set(profile.reactions[item.id] || []);
  if (added) {
    set.add(reactionId);
    applyItemWeights(item, 1.8);
    profile.interactionCount += 1;
  } else {
    set.delete(reactionId);
    applyItemWeights(item, -1.8);
  }
  profile.reactions[item.id] = [...set];
  saveProfile();
}

export function syncLocalFromAccount(accountDoc, allItems = []) {
  if (!accountDoc) return;
  const mergedFavs = new Set([...(profile.favorites || []), ...(accountDoc.favorites || [])]);
  profile.favorites = [...mergedFavs];
  if (accountDoc.ratings) {
    profile.ratings = { ...profile.ratings, ...accountDoc.ratings };
  }
  if (accountDoc.reactions) {
    profile.reactions = { ...profile.reactions, ...accountDoc.reactions };
  }
  if (profile.interactionCount === 0 && allItems.length > 0) {
    const map = new Map(allItems.map((i) => [i.id, i]));
    for (const favId of profile.favorites) {
      if (map.get(favId)) applyItemWeights(map.get(favId), 2.5);
    }
  }
  saveProfile();
}

export function getLocalFavorites() {
  return profile.favorites || [];
}

export function isItemFavorite(itemId) {
  return (profile.favorites || []).includes(itemId);
}

export function getUserItemRating(itemId) {
  return profile.ratings?.[itemId] || 0;
}

export function getUserItemReactions(itemId) {
  return profile.reactions?.[itemId] || [];
}

export function hasPersonalizationHistory() {
  return (profile.interactionCount || 0) > 0 || (profile.favorites || []).length > 0;
}

export function resetRecommendationProfile() {
  const keepFavs = profile.favorites || [];
  const keepRatings = profile.ratings || {};
  const keepReactions = profile.reactions || {};
  profile = {
    ...createEmptyProfile(),
    favorites: keepFavs,
    ratings: keepRatings,
    reactions: keepReactions
  };
  saveProfile();
}

/**
 * Calcule l'affinité personnelle brute d'un item selon le profil local
 */
export function computePersonalAffinity(item) {
  let affinity = 0;
  for (const tag of item.tags || []) {
    affinity += profile.tagWeights[tag.toLowerCase()] || 0;
  }
  if (item.categoryId) affinity += profile.catWeights[item.categoryId] || 0;
  if (item.subcategoryId) affinity += profile.subWeights[item.subcategoryId] || 0;
  for (const mood of item.moods || []) {
    affinity += profile.moodWeights[mood] || 0;
  }

  // Amortissement logarithmique doux pour éviter qu'un seul tag écrase tout
  const normalized =
    affinity >= 0 ? Math.log1p(affinity) * 3.2 : -Math.log1p(Math.abs(affinity)) * 3.6;

  // Pénalité directe forte si l'utilisateur a mal noté cette pépite (1-2★)
  const myRating = profile.ratings?.[item.id] || 0;
  let directAdjust = 0;
  if (myRating > 0 && myRating <= 2) directAdjust -= 18;
  if (myRating >= 4) directAdjust += 2.5;

  return normalized + directAdjust;
}

/**
 * Score global équilibré : Affinité perso + Note 5★ amis + Nouveauté + Fraîcheur + Hasard contrôlé
 */
export function computeItemScore(item, globalStats = {}) {
  const stat = globalStats?.[item.id];
  const count = stat?.count || 0;
  const sum = stat?.sum || 0;

  // Moyenne bayésienne lissée autour de 4.0
  const bayesianAvg = (sum + 4.0 * 2) / (count + 2);
  const reactionTotal = Object.values(stat?.reactions || {}).reduce((a, b) => a + b, 0);
  const communityScore = (bayesianAvg - 3.5) * 3.2 + Math.min(2.5, reactionTotal * 0.25);

  const affinity = computePersonalAffinity(item);

  // Boost nouveauté (30 derniers jours) + coup de cœur éditorial
  let editorialBoost = item.rating === 'Incontournable' ? 1.4 : item.rating === 'Pépite' ? 0.7 : 0;
  if (item.createdAt) {
    const daysOld = (Date.now() - new Date(item.createdAt).getTime()) / 86400000;
    if (!Number.isNaN(daysOld) && daysOld <= 30) {
      editorialBoost += Math.max(0, (30 - daysOld) / 30) * 1.8;
    }
  }

  // Rotation fraîcheur : fait descendre légèrement les pépites déjà ouvertes récemment
  let freshnessPenalty = 0;
  const openedInfo = profile.opened?.[item.id];
  if (openedInfo) {
    const hoursSince = (Date.now() - openedInfo.lastAt) / 3600000;
    if (hoursSince < 12) freshnessPenalty = 5.2;
    else if (hoursSince < 72) freshnessPenalty = 3.0;
    else freshnessPenalty = 1.4;
  }

  // Touche de hasard stabilisé par session (anti-bulle)
  const serendipity = seededJitter(item.id) * 2.3;

  return affinity + communityScore + editorialBoost - freshnessPenalty + serendipity;
}

/**
 * Trie une liste de pépites selon le mode choisi : 'auto' | 'rating' | 'recent' | 'alpha'
 */
export function sortItemsForUser(items, mode = 'auto', globalStats = {}) {
  const list = [...items];

  if (mode === 'rating') {
    return list.sort((a, b) => {
      const sa = globalStats?.[a.id];
      const sb = globalStats?.[b.id];
      const avgA = sa?.count ? sa.sum / sa.count : 0;
      const avgB = sb?.count ? sb.sum / sb.count : 0;
      if (avgB !== avgA) return avgB - avgA;
      return (sb?.count || 0) - (sa?.count || 0);
    });
  }

  if (mode === 'recent') {
    return list.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  }

  if (mode === 'alpha') {
    return list.sort((a, b) => a.title.localeCompare(b.title, 'fr'));
  }

  // Par défaut : 'auto' (Pour toi)
  const scored = list.map((item) => ({
    item,
    score: computeItemScore(item, globalStats)
  }));
  scored.sort((a, b) => b.score - a.score);
  return scored.map((entry) => entry.item);
}

/**
 * Génère la sélection transversale « Pour toi » en haut de l'accueil
 */
export function getForYouItems(items, globalStats = {}, limit = 8) {
  return sortItemsForUser(items, 'auto', globalStats).slice(0, limit);
}

/**
 * Indice discret à afficher sur une carte (« Pour toi » ou « 4.8 ★ »)
 */
export function getCardSmartHint(item, globalStats = {}) {
  const stat = globalStats?.[item.id];
  if (stat?.count > 0) {
    const avg = (stat.sum / stat.count).toFixed(1);
    return `${avg} ★ (${stat.count})`;
  }
  if (hasPersonalizationHistory() && computePersonalAffinity(item) >= 3.2 && !profile.opened?.[item.id]) {
    return 'Pour toi';
  }
  return '';
}
