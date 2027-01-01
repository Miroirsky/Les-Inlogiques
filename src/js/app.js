/**
 * Point d'entrée unique — Les Inlogiques
 * - Mode Visiteur (Split-View à droite, algorithme local, Ma Liste, Le Labo, notes 5★)
 * - Mode Éditeur intégré (déverrouillé uniquement lorsque nigan.midi@gmail.com est connecté)
 */

import '../styles/main.css';
import '../styles/components.css';
import '../styles/admin.css';

import { renderIcon } from './icons.js';
import {
  applyDynamicAccent,
  getPublishedItems,
  loadContentData,
  normalizeData
} from './content.js';
import { initSidebarControls, renderSidebar } from './navigation.js';
import {
  closeDetailDrawer,
  openDetailDrawer,
  openSuggestModal,
  renderCategoryView,
  renderHomeView,
  renderLabView,
  renderMembersView,
  renderMoodView,
  renderMyListView,
  renderUserProfileView,
  stopHeroRotation
} from './ui.js';
import { initSearchPalette } from './search.js';
import { initAuthUI, subscribeAuthState } from './auth.js';
import { resetRecommendationProfile } from './recommender.js';
import {
  applyAuthorEditsToCatalog,
  checkAndEnforceAccountBan,
  fetchAuthorCatalogEdits,
  fetchCloudCatalogOnce,
  fetchGlobalStatsOnce,
  isAdminUser,
  syncUserAccountDoc
} from './social.js';
import {
  enterEditorMode,
  exitEditorMode,
  initEditorModule
} from './editor.js';

const state = {
  data: null,
  editorMode: false,
  view: 'home', // 'home' | 'category' | 'mood' | 'mylist' | 'lab' | 'members' | 'profile'
  activeCategoryId: null,
  activeSubcategoryId: null,
  activeMoodId: null,
  activeTag: null,
  profileUid: null,
  profileName: null,
  sortMode: 'auto',
  openItemSlug: null,
  heroIndex: 0,
  openCategories: new Set()
};

let authUi = null;

function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  if (!container) return;
  const el = document.createElement('div');
  el.className = `toast toast--${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => el.remove(), 3600);
}

function renderAdminModeBar() {
  const bar = document.getElementById('admin-mode-bar');
  if (!bar) return;

  if (!isAdminUser()) {
    bar.hidden = true;
    bar.innerHTML = '';
    return;
  }

  bar.hidden = false;
  bar.innerHTML = `
    <button id="sidebar-editor-toggle" class="admin-mode-toggle-btn ${state.editorMode ? 'is-active' : ''}" type="button">
      <span style="display:inline-flex; align-items:center; gap:8px;">
        ${renderIcon('edit', 14)}
        <span>${state.editorMode ? 'Mode Éditeur actif' : 'Passer en Mode Éditeur'}</span>
      </span>
      <span style="font-size:11px; opacity:0.75;">${state.editorMode ? 'Quitter' : 'ON'}</span>
    </button>
  `;

  bar.querySelector('#sidebar-editor-toggle')?.addEventListener('click', toggleEditorMode);
}

function toggleEditorMode() {
  if (!isAdminUser()) return;
  state.editorMode = !state.editorMode;

  if (state.editorMode) {
    stopHeroRotation();
    state.openItemSlug = null;
    closeDetailDrawer();
    enterEditorMode();
    showToast('Mode Éditeur activé (double-clic pour éditer, Drag & Drop actif, Ctrl+S pour sauvegarder).', 'success');
  } else {
    exitEditorMode();
    renderApp();
    showToast('Retour en vue visiteur.', 'info');
  }

  renderAdminModeBar();
  authUi?.refreshFooter?.();
}

function renderApp() {
  if (!state.data || state.editorMode) return;
  const mainEl = document.getElementById('main-content');

  renderSidebar(state.data, state, callbacks);

  if (state.view === 'category') {
    renderCategoryView(mainEl, state.data, state, callbacks);
  } else if (state.view === 'mood') {
    renderMoodView(mainEl, state.data, state, callbacks);
  } else if (state.view === 'mylist') {
    renderMyListView(mainEl, state.data, state, callbacks);
  } else if (state.view === 'lab') {
    renderLabView(mainEl, state.data, state, callbacks);
  } else if (state.view === 'members') {
    renderMembersView(mainEl, state.data, state, callbacks);
  } else if (state.view === 'profile') {
    renderUserProfileView(mainEl, state.data, state, callbacks);
  } else {
    renderHomeView(mainEl, state.data, state, callbacks);
  }
}

function openItemBySlug(slug, updateHash = true) {
  if (!state.data || state.editorMode) return;
  const item = getPublishedItems(state.data).find((i) => i.slug === slug);
  if (!item) {
    showToast('Cette pépite est introuvable ou a été retirée.', 'error');
    return;
  }

  state.openItemSlug = item.slug;

  if (updateHash && window.location.hash !== `#/item/${slug}`) {
    window.history.pushState(null, '', `#/item/${encodeURIComponent(slug)}`);
  }

  openDetailDrawer(state.data, item, {
    onClose: handleCloseDrawer,
    onOpenItem: (nextSlug) => openItemBySlug(nextSlug, true),
    onToast: showToast,
    onRequireEmailAuth: () => authUi?.openAuthModal('login'),
    onRefreshSidebar: () => renderSidebar(state.data, state, callbacks),
    onRefreshApp: () => renderApp(),
    onOpenUserProfile: (uid, name) => callbacks.onOpenUserProfile(uid, name)
  });
}

function handleCloseDrawer() {
  state.openItemSlug = null;
  closeDetailDrawer();
  if (window.location.hash.startsWith('#/item/')) {
    window.history.pushState(null, '', window.location.pathname + window.location.search);
  }
}

function syncFromHash() {
  if (state.editorMode) return;
  const match = window.location.hash.match(/^#\/item\/(.+)$/);
  if (match) {
    const slug = decodeURIComponent(match[1]);
    openItemBySlug(slug, false);
  } else {
    state.openItemSlug = null;
    closeDetailDrawer();
  }
}

const callbacks = {
  onNavigateHome() {
    if (state.editorMode) return;
    state.view = 'home';
    state.activeCategoryId = null;
    state.activeSubcategoryId = null;
    state.activeMoodId = null;
    state.activeTag = null;
    window.scrollTo({ top: 0, behavior: 'smooth' });
    renderApp();
  },

  onNavigateCategory(categoryId, subcategoryId = null) {
    state.view = 'category';
    state.activeCategoryId = categoryId;
    state.activeSubcategoryId = subcategoryId;
    state.activeMoodId = null;
    state.activeTag = null;
    state.openCategories.add(categoryId);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    renderApp();
  },

  onNavigateMood(moodId) {
    state.view = 'mood';
    state.activeMoodId = moodId;
    state.activeCategoryId = null;
    state.activeSubcategoryId = null;
    state.activeTag = null;
    window.scrollTo({ top: 0, behavior: 'smooth' });
    renderApp();
  },

  onNavigateMyList() {
    state.view = 'mylist';
    state.activeCategoryId = null;
    state.activeSubcategoryId = null;
    state.activeMoodId = null;
    window.scrollTo({ top: 0, behavior: 'smooth' });
    renderApp();
  },

  onNavigateLab() {
    state.view = 'lab';
    state.activeCategoryId = null;
    state.activeSubcategoryId = null;
    state.activeMoodId = null;
    window.scrollTo({ top: 0, behavior: 'smooth' });
    renderApp();
  },

  onNavigateMembers() {
    if (state.editorMode) toggleEditorMode();
    state.view = 'members';
    state.activeCategoryId = null;
    state.activeSubcategoryId = null;
    state.activeMoodId = null;
    window.scrollTo({ top: 0, behavior: 'smooth' });
    renderApp();
  },

  onOpenUserProfile(uid, name = 'Membre') {
    if (state.editorMode) toggleEditorMode();
    state.view = 'profile';
    state.profileUid = uid || '';
    state.profileName = name || 'Membre';
    state.activeCategoryId = null;
    state.activeSubcategoryId = null;
    state.activeMoodId = null;
    window.scrollTo({ top: 0, behavior: 'smooth' });
    renderApp();
  },

  onToast: showToast,
  onRequireEmailAuth: () => authUi?.openAuthModal('login'),

  onSurprise() {
    if (!state.data) return;
    const pool = getPublishedItems(state.data);
    if (pool.length === 0) return;
    const picked = pool[Math.floor(Math.random() * pool.length)];
    openItemBySlug(picked.slug, true);
  },

  onOpenSuggest() {
    if (!state.data) return;
    openSuggestModal(state.data, {
      onToast: showToast,
      onRequireEmailAuth: () => authUi?.openAuthModal('login'),
      onSubmitted: () => {
        state.view = 'lab';
        renderApp();
      }
    });
  },

  onOpenItem(slug) {
    openItemBySlug(slug, true);
  }
};

async function bootstrap() {
  // Empêche le bouton logo de naviguer pendant qu'on édite le nom/slogan au double-clic
  document.getElementById('brand-home-btn')?.addEventListener(
    'click',
    (e) => {
      if (
        state.editorMode ||
        e.target.getAttribute?.('contenteditable') === 'true'
      ) {
        e.stopImmediatePropagation();
      }
    },
    true
  );

  initSidebarControls(state, callbacks);
  initSearchPalette(() => state.data, (slug) => {
    if (state.editorMode) toggleEditorMode();
    openItemBySlug(slug, true);
  });

  await initEditorModule({
    getData: () => state.data,
    setData: (next) => {
      state.data = next;
    },
    onToast: showToast,
    onOpenMembersFromEditor: () => callbacks.onNavigateMembers()
  });

  authUi = initAuthUI(showToast, {
    isEditorActive: () => state.editorMode,
    onToggleEditor: toggleEditorMode,
    onOpenMyProfile: (uid, name) => callbacks.onOpenUserProfile(uid, name),
    onResetRecommendations: () => {
      resetRecommendationProfile();
      showToast('Ton profil local de recommandation a été réinitialisé.', 'success');
      renderApp();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !state.editorMode && state.openItemSlug) {
      handleCloseDrawer();
    }
  });

  window.addEventListener('hashchange', syncFromHash);

  try {
    state.data = await loadContentData();
    document.title = `${state.data.site.name} — ${state.data.site.slogan}`;
    applyDynamicAccent(state.data.site.defaultAccent);
    renderApp();
    syncFromHash();

    // Charge les modifications publiées sur le Cloud par l'admin + les détails optionnels des auteurs
    Promise.all([fetchCloudCatalogOnce(false), fetchAuthorCatalogEdits(false)]).then(
      ([cloudCatalog, authorEdits]) => {
        if (!state.editorMode) {
          if (cloudCatalog) {
            state.data = normalizeData(cloudCatalog);
          }
          if (authorEdits) {
            applyAuthorEditsToCatalog(state.data, authorEdits);
          }
          document.title = `${state.data.site.name} — ${state.data.site.slogan}`;
          if (state.view !== 'lab' && state.view !== 'members' && state.view !== 'profile') {
            renderApp();
          }
          if (state.openItemSlug) openItemBySlug(state.openItemSlug, false);
        }
      }
    );

    // Charge le document unique meta/stats (notes 5★ + réactions, cache 10 min)
    fetchGlobalStatsOnce(false).then(() => {
      if (!state.editorMode && state.view === 'home') renderApp();
      if (!state.editorMode && state.openItemSlug) openItemBySlug(state.openItemSlug, false);
    });

    // Réagit aux connexions / déconnexions + vérifie si un compte a été supprimé par l'admin
    subscribeAuthState(async (user) => {
      if (user && !user.isAnonymous) {
        const banned = await checkAndEnforceAccountBan(user);
        if (banned) {
          showToast("Ce compte utilisateur a été supprimé par l'administrateur.", 'error');
          return;
        }
      }

      if (!isAdminUser(user) && state.editorMode) {
        state.editorMode = false;
        exitEditorMode();
        renderApp();
      }
      renderAdminModeBar();
      authUi?.refreshFooter?.();

      if (user && !user.isAnonymous && state.data) {
        await syncUserAccountDoc(user, state.data.items);
        if (!state.editorMode) {
          renderSidebar(state.data, state, callbacks);
          if (state.view === 'mylist' || state.view === 'lab') renderApp();
          if (state.openItemSlug) openItemBySlug(state.openItemSlug, false);
        }
      }
    });
  } catch (err) {
    const mainEl = document.getElementById('main-content');
    mainEl.innerHTML = `<section class="catalog-view">
      <div class="empty-state">
        <h2 style="margin-top:0">Impossible de charger Les Inlogiques</h2>
        <p>${err.message}</p>
      </div>
    </section>`;
  }
}

bootstrap();
