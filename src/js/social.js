/**
 * Module Social, Profils Utilisateurs & Économie Serveur (Cloud Firestore) :
 *  - 1 doc agrégé `meta/stats` mis en cache localement (notes 5★ + réactions en 1 clic)
 *  - 1 doc `meta/catalog` (publications Cloud de l'admin)
 *  - Collection `profiles/{uid}` (profils publics des membres + leurs publications)
 *  - Collection `bannedUsers/{uid}` (suppression / révocation d'un compte par l'admin)
 *  - Collection `itemAuthorEdits/{itemId}` (modification des champs non obligatoires par l'auteur sur ses pépites promues)
 *  - Collection `suggestions` (« Le Labo » : création, édition champs non obligatoires par l'auteur / tout par l'admin, votes)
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
  setDoc,
  updateDoc,
  where
} from 'firebase/firestore';
import { deleteUser, signOut, updateProfile } from 'firebase/auth';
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
const STATS_TTL_MS = 10 * 60 * 1000;
const CATALOG_CACHE_KEY = 'inlogiques_catalog_cache_v1';
const CATALOG_TTL_MS = 5 * 60 * 1000;
const AUTHOR_EDITS_CACHE_KEY = 'inlogiques_author_edits_v1';
const AUTHOR_EDITS_TTL_MS = 5 * 60 * 1000;

let globalStats = loadCachedStats();
let userAccountDoc = null;
let labSuggestionsCache = null;
let profilesCache = null;
let authorEditsCache = null;

function loadCachedStats() {
  try {
    const raw = localStorage.getItem(STATS_CACHE_KEY);
    if (!raw) return {};
    return JSON.parse(raw)?.items || {};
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
 * Vérifie si l'utilisateur courant a été supprimé par l'administrateur.
 * Si oui, tente de purger son entrée Firebase Auth et le déconnecte immédiatement.
 */
export async function checkAndEnforceAccountBan(user) {
  if (!user || user.isAnonymous || isAdminUser(user)) return false;
  try {
    const banSnap = await getDoc(doc(db, 'bannedUsers', user.uid));
    if (banSnap.exists()) {
      try {
        await deleteUser(user);
      } catch {
        await signOut(auth);
      }
      return true;
    }
  } catch {
    // Ignore offline
  }
  return false;
}

/**
 * Synchronise le profil public `profiles/{uid}` et le doc privé `users/{uid}` à la connexion
 */
export async function syncUserAccountDoc(user, allItems = []) {
  if (!isEmailAuthenticatedUser(user)) {
    userAccountDoc = null;
    return null;
  }

  try {
    // 1. Synchroniser le profil public visible dans « Membres »
    const profileRef = doc(db, 'profiles', user.uid);
    const profileSnap = await getDoc(profileRef);
    const fallbackName = user.displayName || user.email?.split('@')[0] || 'Membre';

    if (!profileSnap.exists()) {
      await setDoc(profileRef, {
        uid: user.uid,
        displayName: fallbackName,
        email: user.email || '',
        bio: '',
        isAdmin: isAdminUser(user),
        createdAt: Date.now()
      });
      profilesCache = null;
    } else {
      const existing = profileSnap.data();
      if (user.displayName && existing.displayName !== user.displayName) {
        await setDoc(profileRef, { displayName: user.displayName }, { merge: true });
        profilesCache = null;
      }
    }

    // 2. Synchroniser le document privé `users/{uid}` (Ma Liste + votes)
    const userRef = doc(db, 'users', user.uid);
    const snap = await getDoc(userRef);
    if (snap.exists()) {
      userAccountDoc = snap.data();
      syncLocalFromAccount(userAccountDoc, allItems);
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

/* ==========================================================================
   PROFILS UTILISATEURS, ANNUAIRE MEMBRES & SUPPRESSION DE COMPTE
   ========================================================================== */

export async function fetchAllProfiles(force = false) {
  if (profilesCache && !force) return profilesCache;
  try {
    const q = query(collection(db, 'profiles'), orderBy('createdAt', 'desc'), limit(100));
    const snap = await getDocs(q);
    profilesCache = snap.docs.map((d) => ({ uid: d.id, ...d.data() }));
    return profilesCache;
  } catch {
    return [];
  }
}

export async function fetchUserProfile(uid) {
  if (!uid) return null;
  if (profilesCache) {
    const found = profilesCache.find((p) => p.uid === uid);
    if (found) return found;
  }
  try {
    const snap = await getDoc(doc(db, 'profiles', uid));
    if (snap.exists()) return { uid: snap.id, ...snap.data() };
  } catch {
    // Ignore
  }
  return null;
}

export async function updateMemberProfile(targetUid, { displayName, bio }) {
  const user = auth.currentUser;
  if (!isEmailAuthenticatedUser(user)) {
    throw new Error('Connexion requise.');
  }
  if (user.uid !== targetUid && !isAdminUser(user)) {
    throw new Error("Vous ne pouvez modifier que votre propre profil.");
  }

  const cleanName = String(displayName || '').trim().slice(0, 50) || 'Membre';
  const cleanBio = String(bio || '').trim().slice(0, 240);

  await setDoc(
    doc(db, 'profiles', targetUid),
    { displayName: cleanName, bio: cleanBio },
    { merge: true }
  );

  if (user.uid === targetUid) {
    try {
      await updateProfile(user, { displayName: cleanName });
    } catch {
      // Ignore
    }
  }
  profilesCache = null;
}

/**
 * Supprime un compte utilisateur :
 *  - Si appelé par l'admin sur un autre utilisateur : supprime son profil public, son doc privé,
 *    ses propositions en attente dans Le Labo et inscrit son UID dans `bannedUsers/{uid}`
 *    pour révoquer tout accès et purger son compte Auth dès sa prochaine visite.
 *  - Si appelé par l'utilisateur sur lui-même : supprime ses docs + supprime son compte Firebase Auth.
 */
export async function deleteMemberAccount(targetUid, { removeLabSuggestions = true } = {}) {
  const current = auth.currentUser;
  if (!isEmailAuthenticatedUser(current)) {
    throw new Error('Connexion requise.');
  }

  const isSelf = current.uid === targetUid;
  const adminActing = isAdminUser(current);

  if (!isSelf && !adminActing) {
    throw new Error('Seul l’administrateur peut supprimer le compte d’un autre utilisateur.');
  }

  if (isSelf && adminActing) {
    throw new Error('Par sécurité, le compte administrateur principal ne peut pas être auto-supprimé ici.');
  }

  // 1. Supprimer les propositions du Labo de cet utilisateur si demandé
  if (removeLabSuggestions) {
    try {
      const q = query(collection(db, 'suggestions'), where('authorUid', '==', targetUid));
      const snap = await getDocs(q);
      await Promise.all(snap.docs.map((d) => deleteDoc(doc(db, 'suggestions', d.id))));
      labSuggestionsCache = null;
    } catch {
      // Ignore
    }
  }

  // 2. Supprimer son profil public et ses données privées
  try {
    await deleteDoc(doc(db, 'profiles', targetUid));
  } catch {
    // Ignore
  }
  try {
    await deleteDoc(doc(db, 'users', targetUid));
  } catch {
    // Ignore
  }

  // 3. Si suppression par l'Admin : inscrire dans `bannedUsers/{uid}` pour bloquer toute reconnexion
  if (adminActing && !isSelf) {
    await setDoc(doc(db, 'bannedUsers', targetUid), {
      deletedAt: Date.now(),
      deletedBy: current.email
    });
  }

  // 4. Si auto-suppression par l'utilisateur lui-même : supprimer l'utilisateur Firebase Auth
  if (isSelf) {
    try {
      await deleteUser(current);
    } catch {
      await signOut(auth);
    }
  }

  profilesCache = null;
}

/* ==========================================================================
   STATS PUBLIQUES (NOTES 5★, RÉACTIONS & MA LISTE)
   ========================================================================== */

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
      saveCachedStats(snap.data().items || {});
    }
  } catch {
    // Offline fallback
  }
  return globalStats;
}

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
      // Ignore offline
    }
  }
  return isFav;
}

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
    const current = { sum: 0, count: 0, reactions: {}, ...(itemsMap[item.id] || {}) };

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
    const current = { sum: 0, count: 0, reactions: {}, ...(itemsMap[item.id] || {}) };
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

    const updatedUserReactions = { ...(userData.reactions || {}), [item.id]: [...userList] };
    tx.set(statsRef, { items: itemsMap, updatedAt: Date.now() }, { merge: true });
    tx.set(userRef, { reactions: updatedUserReactions }, { merge: true });
  });

  if (nextItemsMap) saveCachedStats(nextItemsMap);
  recordReactionSignal(item, reactionId, added);
  return { added, stats: getItemPublicStats(item.id), myReactions: getUserItemReactions(item.id) };
}

/* ==========================================================================
   LE LABO & ÉDITION DES PUBLICATIONS (AUTEUR = CHAMPS NON OBLIGATOIRES / ADMIN = TOUT)
   ========================================================================== */

export async function fetchLabSuggestions(force = false) {
  if (labSuggestionsCache && !force) return labSuggestionsCache;
  try {
    const q = query(collection(db, 'suggestions'), orderBy('createdAt', 'desc'), limit(80));
    const snap = await getDocs(q);
    labSuggestionsCache = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    return labSuggestionsCache;
  } catch {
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

  const authorName = user.displayName || user.email?.split('@')[0] || 'Ami';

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

/**
 * Modifie une proposition du Labo :
 * - L'auteur ne peut modifier QUE les champs non obligatoires (subcategoryId, description, tags, moods, image, badges)
 * - L'admin (nigan.midi@gmail.com) peut modifier TOUS les champs (y compris title, url, tagline, categoryId)
 */
export async function updateLabSuggestion(suggestionId, changes) {
  const user = auth.currentUser;
  if (!isEmailAuthenticatedUser(user)) {
    throw new Error('Connexion requise.');
  }

  const sugRef = doc(db, 'suggestions', suggestionId);
  const snap = await getDoc(sugRef);
  if (!snap.exists()) throw new Error('Proposition introuvable.');
  const current = snap.data();

  const admin = isAdminUser(user);
  const isAuthor = current.authorUid === user.uid;
  if (!admin && !isAuthor) {
    throw new Error("Vous ne pouvez modifier que vos propres publications.");
  }

  const optionalPatch = {
    subcategoryId: String(changes.subcategoryId ?? current.subcategoryId ?? ''),
    description: String(changes.description ?? current.description ?? '').trim(),
    tags: Array.isArray(changes.tags) ? changes.tags : current.tags || [],
    moods: Array.isArray(changes.moods) ? changes.moods : current.moods || [],
    image: String(changes.image ?? current.image ?? '').trim(),
    badges: changes.badges ? { ...(current.badges || {}), ...changes.badges } : current.badges
  };

  const fullPatch = admin
    ? {
        ...optionalPatch,
        title: String(changes.title ?? current.title).trim(),
        url: String(changes.url ?? current.url).trim(),
        tagline: String(changes.tagline ?? current.tagline).trim(),
        categoryId: String(changes.categoryId ?? current.categoryId)
      }
    : optionalPatch;

  await updateDoc(sugRef, fullPatch);
  labSuggestionsCache = null;
  return { id: suggestionId, ...current, ...fullPatch };
}

/**
 * Permet à l'auteur d'une pépite déjà promue au catalogue officiel (`item.discoveredByUid === user.uid`)
 * de modifier ses champs non obligatoires, ou à l'admin de modifier tous les champs directement !
 */
export async function fetchAuthorCatalogEdits(force = false) {
  if (authorEditsCache && !force) return authorEditsCache;
  try {
    if (!force) {
      const raw = localStorage.getItem(AUTHOR_EDITS_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed?.fetchedAt && Date.now() - parsed.fetchedAt < AUTHOR_EDITS_TTL_MS) {
          authorEditsCache = parsed.edits || {};
          return authorEditsCache;
        }
      }
    }
    const snap = await getDocs(collection(db, 'itemAuthorEdits'));
    const map = {};
    snap.docs.forEach((d) => {
      map[d.id] = d.data();
    });
    authorEditsCache = map;
    localStorage.setItem(
      AUTHOR_EDITS_CACHE_KEY,
      JSON.stringify({ edits: map, fetchedAt: Date.now() })
    );
    return map;
  } catch {
    return authorEditsCache || {};
  }
}

export function applyAuthorEditsToCatalog(data, editsMap) {
  if (!data || !editsMap) return data;
  for (const item of data.items) {
    const patch = editsMap[item.id];
    if (!patch) continue;
    if (patch.subcategoryId !== undefined) item.subcategoryId = patch.subcategoryId;
    if (patch.description) item.description = patch.description;
    if (Array.isArray(patch.tags)) item.tags = patch.tags;
    if (Array.isArray(patch.moods)) item.moods = patch.moods;
    if (patch.image) item.image = patch.image;
    if (patch.badges) item.badges = { ...(item.badges || {}), ...patch.badges };
  }
  return data;
}

export async function saveAuthorCatalogOptionalFields(item, changes) {
  const user = auth.currentUser;
  if (!isEmailAuthenticatedUser(user)) {
    throw new Error('Connexion requise.');
  }
  const admin = isAdminUser(user);
  const isAuthor = item.discoveredByUid && item.discoveredByUid === user.uid;
  if (!admin && !isAuthor) {
    throw new Error("Vous ne pouvez modifier que les pépites que vous avez publiées.");
  }

  const optionalPatch = {
    authorUid: item.discoveredByUid || user.uid,
    subcategoryId: String(changes.subcategoryId ?? item.subcategoryId ?? ''),
    description: String(changes.description ?? item.description ?? '').trim(),
    tags: Array.isArray(changes.tags) ? changes.tags : item.tags || [],
    moods: Array.isArray(changes.moods) ? changes.moods : item.moods || [],
    image: String(changes.image ?? item.image ?? '').trim(),
    badges: changes.badges ? { ...(item.badges || {}), ...changes.badges } : item.badges,
    updatedAt: Date.now()
  };

  await setDoc(doc(db, 'itemAuthorEdits', item.id), optionalPatch, { merge: true });
  authorEditsCache = { ...(authorEditsCache || {}), [item.id]: optionalPatch };
  localStorage.setItem(
    AUTHOR_EDITS_CACHE_KEY,
    JSON.stringify({ edits: authorEditsCache, fetchedAt: Date.now() })
  );
  return optionalPatch;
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
    throw new Error('Connexion requise.');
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
    // Offline fallback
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
