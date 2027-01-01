/**
 * Point d'entrée du site public — Les Inlogiques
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
  closeDetailModal,
  openDetailModal,
  renderCategoryView,
  renderHomeView,
  renderMoodView
} from './ui.js';
import { initSearchPalette } from './search.js';
import { initAuthUI } from './auth.js';

const state = {
  data: null,
  view: 'home', // 'home' | 'category' | 'mood'
  activeCategoryId: null,
  activeSubcategoryId: null,
  activeMoodId: null,
  activeTag: null,
  heroIndex: 0,
  openCategories: new Set()
};

function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  if (!container) return;
  const el = document.createElement('div');
  el.className = `toast toast--${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 3400);
}

function renderApp() {
  if (!state.data) return;
  const mainEl = document.getElementById('main-content');

  renderSidebar(state.data, state, callbacks);

  if (state.view === 'category') {
    renderCategoryView(mainEl, state.data, state, callbacks);
  } else if (state.view === 'mood') {
    renderMoodView(mainEl, state.data, state, callbacks);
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

  if (updateHash && window.location.hash !== `#/item/${slug}`) {
    window.history.pushState(null, '', `#/item/${encodeURIComponent(slug)}`);
  }

  openDetailModal(state.data, item, {
    onClose: handleCloseModal,
    onOpenItem: (nextSlug) => openItemBySlug(nextSlug, true),
    onToast: showToast
  });
}

function handleCloseModal() {
  closeDetailModal();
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
    closeDetailModal();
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

  onSurprise() {
    if (!state.data) return;
    const pool = getPublishedItems(state.data);
    if (pool.length === 0) return;
    const picked = pool[Math.floor(Math.random() * pool.length)];
    openItemBySlug(picked.slug, true);
  },

  onOpenItem(slug) {
    openItemBySlug(slug, true);
  }
};

async function bootstrap() {
  initSidebarControls(state, callbacks);
  initSearchPalette(() => state.data, (slug) => openItemBySlug(slug, true));
  initAuthUI(showToast);

  // Fermeture des modales au clic sur l'arrière-plan ou Échap
  const detailOverlay = document.getElementById('detail-modal-overlay');
  detailOverlay?.addEventListener('click', (e) => {
    if (e.target === detailOverlay) handleCloseModal();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !detailOverlay.hidden) {
      handleCloseModal();
    }
  });

  window.addEventListener('hashchange', syncFromHash);

  try {
    state.data = await loadContentData();
    document.title = `${state.data.site.name} — ${state.data.site.slogan}`;
    applyDynamicAccent(state.data.site.defaultAccent);
    renderApp();
    syncFromHash();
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
