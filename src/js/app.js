/**
 * Point d'entrée du site public v2 — Les Inlogiques
 * - Split-View à droite
 * - Algorithme de recommandation local (100 % localStorage)
 * - Firestore ultra-économe (1 doc meta/stats + Ma Liste + Le Labo)
 */

import '../styles/main.css';
import '../styles/components.css';

import {
  applyDynamicAccent,
  getPublishedItems,
  loadContentData
} from './content.js';
import { initSidebarControls, renderSidebar } from './navigation.js';
import {
  closeDetailDrawer,
  openDetailDrawer,
  openSuggestModal,
  renderCategoryView,
  renderHomeView,
  renderLabView,
  renderMoodView,
  renderMyListView
} from './ui.js';
import { initSearchPalette } from './search.js';
import { initAuthUI, subscribeAuthState } from './auth.js';
import { resetRecommendationProfile } from './recommender.js';
import { fetchGlobalStatsOnce, syncUserAccountDoc } from './social.js';

const state = {
  data: null,
  view: 'home', // 'home' | 'category' | 'mood' | 'mylist' | 'lab'
  activeCategoryId: null,
  activeSubcategoryId: null,
  activeMoodId: null,
  activeTag: null,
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

function renderApp() {
  if (!state.data) return;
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
  } else {
    renderHomeView(mainEl, state.data, state, callbacks);
  }
}

function openItemBySlug(slug, updateHash = true) {
  if (!state.data) return;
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
    onRefreshSidebar: () => renderSidebar(state.data, state, callbacks)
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
  initSidebarControls(state, callbacks);
  initSearchPalette(() => state.data, (slug) => openItemBySlug(slug, true));

  authUi = initAuthUI(showToast, {
    onResetRecommendations: () => {
      resetRecommendationProfile();
      showToast('Ton profil local de recommandation a été réinitialisé.', 'success');
      renderApp();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && state.openItemSlug) {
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

    // Chargement asynchrone ultra-économe du document unique meta/stats (avec cache local 10 min)
    fetchGlobalStatsOnce(false).then(() => {
      if (state.view !== 'lab') renderApp();
      if (state.openItemSlug) openItemBySlug(state.openItemSlug, false);
    });

    // Synchronisation de Ma Liste & des votes lors de la connexion d'un compte e-mail
    subscribeAuthState(async (user) => {
      if (user && !user.isAnonymous && state.data) {
        await syncUserAccountDoc(user, state.data.items);
        renderSidebar(state.data, state, callbacks);
        if (state.view === 'mylist' || state.view === 'lab') renderApp();
        if (state.openItemSlug) openItemBySlug(state.openItemSlug, false);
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
