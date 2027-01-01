/**
 * Module Social & Économie Serveur (Cloud Firestore) :
 *  - 1 seul document agrégé `meta/stats` mis en cache localement (notes 5★ + réactions en 1 clic)
 *  - 1 seul document utilisateur `users/{uid}` (Ma Liste synchronisée + votes de l'utilisateur)
 *  - Collection `suggestions` pour « Le Labo / Propositions » + votes « Pour / Bof » + promotion Admin
 */

import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  setDoc
} from 'firebase/firestore';
import { ADMIN_EMAIL, auth, db } from './firebase.js';
import {
  getLocalFavorites,
  getUserItemRating,
  getUserItemReactions,
  recordItemRatingSignal,
  recordReactionSignal,
  syncLocalFromAccount,
  toggleLocalFavorite
} from './recommender.js';

export const QUICK_REACTIONS = [
  { id: 'genial', label: 'Génial' },
  { id: 'addictif', label: 'Addictif' },
  { id: 'wtf', label: 'WTF' },
  { id: 'utile', label: 'Utile' }
];

const STATS_CACHE_KEY = 'inlogiques_stats_cache_v1';
const STATS_TTL_MS = 10 * 60 * 1000; // 10 minutes de cache local pour économiser les lectures
const CATALOG_CACHE_KEY = 'inlogiques_catalog_cache_v1';
const CATALOG_TTL_MS = 5 * 60 * 1000; // 5 minutes de cache local pour le catalogue synchronisé

let globalStats = loadCachedStats();
let userAccountDoc = null;
let labSuggestionsCache = null;

function loadCachedStats() {
  try {
    const raw = localStorage.getItem(STATS_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed?.items || {};
  } catch {
    return {};
  }
}

function saveCachedStats(itemsMap) {
  globalStats = itemsMap || {};
  try {
    localStorage.setItem(
      STATS_CACHE_KEY,
      JSON.stringify({ items: globalStats, fetchedAt: Date.now() })
    );
  } catch {
    // Ignore
  }
}

export function getGlobalStats() {
  return globalStats;
}

export function getItemPublicStats(itemId) {
  const s = globalStats?.[itemId] || { sum: 0, count: 0, reactions: {} };
  const average = s.count > 0 ? s.sum / s.count : 0;
  return {
    sum: s.sum || 0,
    count: s.count || 0,
    average,
    reactions: s.reactions || {}
  };
}

export function isEmailAuthenticatedUser(user = auth.currentUser) {
  return Boolean(user && !user.isAnonymous);
}

export function isAdminUser(user = auth.currentUser) {
  return Boolean(
    isEmailAuthenticatedUser(user) &&
      user.email?.toLowerCase() === ADMIN_EMAIL.toLowerCase()
  );
}

/**
 * Charge le document unique `meta/stats` (1 seule lecture Firestore si le cache local a expiré)
 */
export async function fetchGlobalStatsOnce(force = false) {
  try {
    if (!force) {
      const raw = localStorage.getItem(STATS_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed?.fetchedAt && Date.now() - parsed.fetchedAt < STATS_TTL_MS) {
          globalStats = parsed.items || {};
          return globalStats;
        }
      }
    }
    const snap = await getDoc(doc(db, 'meta', 'stats'));
    if (snap.exists()) {
      const data = snap.data();
      saveCachedStats(data.items || {});
    }
  } catch {
    // En mode hors-ligne ou si Firestore n'est pas encore activé, on conserve le cache local sans erreur bloquante
  }
  return globalStats;
}

/**
 * Synchronise le document unique `users/{uid}` à la connexion d'un compte e-mail (1 lecture)
 */
export async function syncUserAccountDoc(user, allItems = []) {
  if (!isEmailAuthenticatedUser(user)) {
    userAccountDoc = null;
    return null;
  }
  try {
    const userRef = doc(db, 'users', user.uid);
    const snap = await getDoc(userRef);
    if (snap.exists()) {
      userAccountDoc = snap.data();
      syncLocalFromAccount(userAccountDoc, allItems);
      // Si des favoris locaux ont été ajoutés avant connexion, on les fusionne
      const mergedFavs = getLocalFavorites();
      if (mergedFavs.length !== (userAccountDoc.favorites || []).length) {
        await setDoc(userRef, { favorites: mergedFavs }, { merge: true });
      }
    } else {
      userAccountDoc = {
        favorites: getLocalFavorites(),
        ratings: {},
        reactions: {},
        labVotes: {}
      };
      await setDoc(userRef, userAccountDoc, { merge: true });
    }
    return userAccountDoc;
  } catch {
    return null;
  }
}

/**
 * Bascule un favori dans « Ma Liste » (local immédiat + sync Firestore si connecté)
 */
export async function toggleFavoriteItem(item) {
  const isFav = toggleLocalFavorite(item);
  const user = auth.currentUser;
  if (isEmailAuthenticatedUser(user)) {
    try {
      await setDoc(
        doc(db, 'users', user.uid),
        { favorites: getLocalFavorites() },
        { merge: true }
      );
    } catch {
      // Garde l'état local en cas d'absence réseau
    }
  }
  return isFav;
}

/**
 * Attribue ou modifie une note 1..5★ sur une pépite officielle (comptes e-mail uniquement)
 */
export async function rateCatalogItem(item, stars) {
  const user = auth.currentUser;
  if (!isEmailAuthenticatedUser(user)) {
    throw new Error('Connectez-vous avec un compte e-mail pour noter une pépite.');
  }
  const cleanStars = Math.max(1, Math.min(5, Math.round(Number(stars))));
  const prevLocal = getUserItemRating(item.id);

  const statsRef = doc(db, 'meta', 'stats');
  const userRef = doc(db, 'users', user.uid);

  let nextItemsMap = null;

  await runTransaction(db, async (tx) => {
    const [statsSnap, userSnap] = await Promise.all([tx.get(statsRef), tx.get(userRef)]);
    const userData = userSnap.exists() ? userSnap.data() : { ratings: {} };
    const prevStars = Number(userData.ratings?.[item.id] || 0);

    const itemsMap = statsSnap.exists() ? { ...(statsSnap.data().items || {}) } : {};
    const current = {
      sum: 0,
      count: 0,
      reactions: {},
      ...(itemsMap[item.id] || {})
    };

    if (prevStars > 0) {
      current.sum = Math.max(0, current.sum - prevStars + cleanStars);
    } else {
      current.sum += cleanStars;
      current.count += 1;
    }

    itemsMap[item.id] = current;
    nextItemsMap = itemsMap;

    const updatedRatings = { ...(userData.ratings || {}), [item.id]: cleanStars };
    tx.set(statsRef, { items: itemsMap, updatedAt: Date.now() }, { merge: true });
    tx.set(userRef, { ratings: updatedRatings }, { merge: true });
  });

  if (nextItemsMap) saveCachedStats(nextItemsMap);
  recordItemRatingSignal(item, cleanStars, prevLocal);
  return getItemPublicStats(item.id);
}

/**
 * Bascule un tag-réaction rapide (« genial », « addictif », « wtf », « utile »)
 */
export async function toggleItemReaction(item, reactionId) {
  const user = auth.currentUser;
  if (!isEmailAuthenticatedUser(user)) {
    throw new Error('Connectez-vous avec un compte e-mail pour réagir.');
  }

  const statsRef = doc(db, 'meta', 'stats');
  const userRef = doc(db, 'users', user.uid);

  let nextItemsMap = null;
  let added = false;

  await runTransaction(db, async (tx) => {
    const [statsSnap, userSnap] = await Promise.all([tx.get(statsRef), tx.get(userRef)]);
    const userData = userSnap.exists() ? userSnap.data() : { reactions: {} };
    const userList = new Set(userData.reactions?.[item.id] || []);

    const itemsMap = statsSnap.exists() ? { ...(statsSnap.data().items || {}) } : {};
    const current = {
      sum: 0,
      count: 0,
      reactions: {},
      ...(itemsMap[item.id] || {})
    };
    const reactionsMap = { ...(current.reactions || {}) };

    if (userList.has(reactionId)) {
      userList.delete(reactionId);
      reactionsMap[reactionId] = Math.max(0, (reactionsMap[reactionId] || 1) - 1);
      added = false;
    } else {
      userList.add(reactionId);
      reactionsMap[reactionId] = (reactionsMap[reactionId] || 0) + 1;
      added = true;
    }

    current.reactions = reactionsMap;
    itemsMap[item.id] = current;
    nextItemsMap = itemsMap;

    const updatedUserReactions = {
      ...(userData.reactions || {}),
      [item.id]: [...userList]
    };

    tx.set(statsRef, { items: itemsMap, updatedAt: Date.now() }, { merge: true });
    tx.set(userRef, { reactions: updatedUserReactions }, { merge: true });
  });

  if (nextItemsMap) saveCachedStats(nextItemsMap);
  recordReactionSignal(item, reactionId, added);
  return { added, stats: getItemPublicStats(item.id), myReactions: getUserItemReactions(item.id) };
}

/* ==========================================================================
   LE LABO / PROPOSITIONS COMMUNAUTAIRES
   ========================================================================== */

export async function fetchLabSuggestions(force = false) {
  if (labSuggestionsCache && !force) return labSuggestionsCache;
  try {
    const q = query(collection(db, 'suggestions'), orderBy('createdAt', 'desc'), limit(60));
    const snap = await getDocs(q);
    labSuggestionsCache = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    return labSuggestionsCache;
  } catch (err) {
    throw new Error(
      "Impossible de charger Le Labo. Vérifiez que Cloud Firestore est activé dans la console Firebase."
    );
  }
}

export async function submitLabSuggestion(payload) {
  const user = auth.currentUser;
  if (!isEmailAuthenticatedUser(user)) {
    throw new Error('Connectez-vous avec un compte e-mail pour suggérer une pépite.');
  }

  const authorName =
    user.displayName || user.email?.split('@')[0] || 'Ami';

  const docData = {
    title: String(payload.title || '').trim(),
    url: String(payload.url || '').trim(),
    tagline: String(payload.tagline || '').trim(),
    description: String(payload.description || payload.tagline || '').trim(),
    categoryId: String(payload.categoryId || ''),
    subcategoryId: String(payload.subcategoryId || ''),
    tags: Array.isArray(payload.tags) ? payload.tags : [],
    moods: Array.isArray(payload.moods) ? payload.moods : [],
    image: String(payload.image || '').trim(),
    badges: payload.badges || {
      pricing: 'Gratuit',
      language: 'FR / EN',
      accountRequired: false,
      mobileFriendly: true
    },
    authorUid: user.uid,
    authorName,
    upCount: 1,
    mehCount: 0,
    voters: { [user.uid]: 'up' },
    createdAt: Date.now()
  };

  const ref = await addDoc(collection(db, 'suggestions'), docData);
  labSuggestionsCache = null;
  return { id: ref.id, ...docData };
}

export async function voteLabSuggestion(suggestionId, choice) {
  const user = auth.currentUser;
  if (!isEmailAuthenticatedUser(user)) {
    throw new Error('Connectez-vous avec un compte e-mail pour voter dans Le Labo.');
  }
  if (choice !== 'up' && choice !== 'meh') return null;

  const sugRef = doc(db, 'suggestions', suggestionId);
  let updated = null;

  await runTransaction(db, async (tx) => {
    const snap = await tx.get(sugRef);
    if (!snap.exists()) throw new Error('Cette proposition a déjà été traitée.');
    const data = snap.data();
    const voters = { ...(data.voters || {}) };
    const prev = voters[user.uid] || null;

    let upCount = data.upCount || 0;
    let mehCount = data.mehCount || 0;

    if (prev === choice) {
      // Annuler son vote
      delete voters[user.uid];
      if (choice === 'up') upCount = Math.max(0, upCount - 1);
      else mehCount = Math.max(0, mehCount - 1);
    } else {
      if (prev === 'up') upCount = Math.max(0, upCount - 1);
      if (prev === 'meh') mehCount = Math.max(0, mehCount - 1);
      voters[user.uid] = choice;
      if (choice === 'up') upCount += 1;
      else mehCount += 1;
    }

    updated = { ...data, id: suggestionId, upCount, mehCount, voters };
    tx.update(sugRef, { upCount, mehCount, voters });
  });

  if (labSuggestionsCache && updated) {
    labSuggestionsCache = labSuggestionsCache.map((s) => (s.id === suggestionId ? updated : s));
  }
  return updated;
}

export async function deleteLabSuggestion(suggestionId) {
  const user = auth.currentUser;
  if (!isEmailAuthenticatedUser(user)) {
    throw new Error('Connectez-vous avec votre compte administrateur pour modérer Le Labo.');
  }
  await deleteDoc(doc(db, 'suggestions', suggestionId));
  if (labSuggestionsCache) {
    labSuggestionsCache = labSuggestionsCache.filter((s) => s.id !== suggestionId);
  }
}

/* ==========================================================================
   SYNCHRONISATION CLOUD DU CATALOGUE (MODE ÉDITEUR — nigan.midi@gmail.com)
   ========================================================================== */

export async function fetchCloudCatalogOnce(force = false) {
  try {
    if (!force) {
      const raw = localStorage.getItem(CATALOG_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed?.fetchedAt && Date.now() - parsed.fetchedAt < CATALOG_TTL_MS) {
          return parsed.catalog || null;
        }
      }
    }
    const snap = await getDoc(doc(db, 'meta', 'catalog'));
    if (snap.exists()) {
      const catalog = snap.data()?.catalog || null;
      if (catalog) {
        localStorage.setItem(
          CATALOG_CACHE_KEY,
          JSON.stringify({ catalog, fetchedAt: Date.now() })
        );
      }
      return catalog;
    }
  } catch {
    // Silencieux hors-ligne ou si Firestore n'est pas configuré
  }
  return null;
}

export async function saveCloudCatalog(catalogData) {
  if (!isAdminUser()) {
    throw new Error('Seul le compte administrateur peut publier le catalogue sur le Cloud.');
  }
  await setDoc(doc(db, 'meta', 'catalog'), {
    catalog: catalogData,
    updatedAt: Date.now()
  });
  try {
    localStorage.setItem(
      CATALOG_CACHE_KEY,
      JSON.stringify({ catalog: catalogData, fetchedAt: Date.now() })
    );
  } catch {
    // Ignore
  }
}
