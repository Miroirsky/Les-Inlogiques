/**
 * Barre latérale gauche (inspiration ChatGPT) :
 * - Accueil, Recherche, Ma Liste, Le Labo, Surprends-moi, Suggérer une pépite
 * - Catégories + sous-catégories dépliables
 * - Filtres Humeur / Temps dispo
 */

import { renderIcon } from './icons.js';
import { escapeHtml, getItemsByCategory } from './content.js';
import { getLocalFavorites } from './recommender.js';

export function initSidebarControls(state, callbacks) {
  const shell = document.getElementById('app-shell');
  const backdrop = document.getElementById('sidebar-backdrop');
  const collapseBtn = document.getElementById('sidebar-collapse-btn');
  const expandBtn = document.getElementById('sidebar-expand-btn');
  const brandHomeBtn = document.getElementById('brand-home-btn');
  const navHomeBtn = document.getElementById('nav-home');
  const navMyListBtn = document.getElementById('nav-mylist');
  const navLabBtn = document.getElementById('nav-lab');
  const navMembersBtn = document.getElementById('nav-members');
  const navSurpriseBtn = document.getElementById('nav-surprise-btn');
  const navSuggestBtn = document.getElementById('nav-suggest-btn');

  const isMobile = () => window.matchMedia('(max-width: 960px)').matches;

  function closeMobileDrawer() {
    shell.classList.remove('mobile-sidebar-open');
  }

  collapseBtn?.addEventListener('click', () => {
    if (isMobile()) closeMobileDrawer();
    else shell.classList.add('sidebar-collapsed');
  });

  expandBtn?.addEventListener('click', () => {
    if (isMobile()) shell.classList.add('mobile-sidebar-open');
    else shell.classList.remove('sidebar-collapsed');
  });

  backdrop?.addEventListener('click', closeMobileDrawer);

  brandHomeBtn?.addEventListener('click', () => {
    callbacks.onNavigateHome();
    closeMobileDrawer();
  });

  navHomeBtn?.addEventListener('click', () => {
    callbacks.onNavigateHome();
    closeMobileDrawer();
  });

  navMyListBtn?.addEventListener('click', () => {
    callbacks.onNavigateMyList();
    closeMobileDrawer();
  });

  navLabBtn?.addEventListener('click', () => {
    callbacks.onNavigateLab();
    closeMobileDrawer();
  });

  navMembersBtn?.addEventListener('click', () => {
    callbacks.onNavigateMembers();
    closeMobileDrawer();
  });

  navSurpriseBtn?.addEventListener('click', () => {
    callbacks.onSurprise();
    closeMobileDrawer();
  });

  navSuggestBtn?.addEventListener('click', () => {
    callbacks.onOpenSuggest();
    closeMobileDrawer();
  });

  return { closeMobileDrawer };
}

export function renderSidebar(data, state, callbacks) {
  const brandNameEl = document.getElementById('brand-name');
  const brandSloganEl = document.getElementById('brand-slogan');
  const categoriesEl = document.getElementById('sidebar-categories');
  const moodsEl = document.getElementById('sidebar-moods');
  const navHomeBtn = document.getElementById('nav-home');
  const navMyListBtn = document.getElementById('nav-mylist');
  const navMyListCount = document.getElementById('nav-mylist-count');
  const navLabBtn = document.getElementById('nav-lab');
  const navMembersBtn = document.getElementById('nav-members');

  if (brandNameEl) brandNameEl.textContent = data.site.name;
  if (brandSloganEl) brandSloganEl.textContent = data.site.slogan;

  navHomeBtn?.classList.toggle('is-active', state.view === 'home');
  navMyListBtn?.classList.toggle('is-active', state.view === 'mylist');
  navLabBtn?.classList.toggle('is-active', state.view === 'lab');
  navMembersBtn?.classList.toggle('is-active', state.view === 'members' || state.view === 'profile');

  if (navMyListCount) {
    navMyListCount.textContent = String(getLocalFavorites().length);
  }

  categoriesEl.innerHTML = data.categories
    .map((cat) => {
      const count = getItemsByCategory(data, cat.id).length;
      const hasSubs = Array.isArray(cat.subcategories) && cat.subcategories.length > 0;
      const isOpen = state.openCategories.has(cat.id);
      const isActive =
        state.view === 'category' &&
        state.activeCategoryId === cat.id &&
        !state.activeSubcategoryId;

      const subsHtml = hasSubs
        ? `<div class="nav-sublist">
            ${cat.subcategories
              .map((sub) => {
                const subCount = getItemsByCategory(data, cat.id, sub.id).length;
                const subActive =
                  state.view === 'category' &&
                  state.activeCategoryId === cat.id &&
                  state.activeSubcategoryId === sub.id;
                return `<button
                  class="nav-subitem ${subActive ? 'is-active' : ''}"
                  type="button"
                  data-cat-id="${escapeHtml(cat.id)}"
                  data-sub-id="${escapeHtml(sub.id)}"
                >
                  <span>${escapeHtml(sub.name)}</span>
                  <span class="nav-item-count">${subCount}</span>
                </button>`;
              })
              .join('')}
          </div>`
        : '';

      return `<div class="nav-cat-block ${isOpen ? 'is-open' : ''}" data-cat-block="${escapeHtml(cat.id)}">
        <div class="nav-cat-row">
          <button
            class="nav-item ${isActive ? 'is-active' : ''}"
            type="button"
            data-cat-select="${escapeHtml(cat.id)}"
          >
            ${renderIcon(cat.icon, 16)}
            <span>${escapeHtml(cat.name)}</span>
            <span class="nav-item-count">${count}</span>
          </button>
          ${
            hasSubs
              ? `<button
                  class="nav-chevron"
                  type="button"
                  data-cat-toggle="${escapeHtml(cat.id)}"
                  aria-label="Déplier ${escapeHtml(cat.name)}"
                  aria-expanded="${isOpen}"
                >
                  ${renderIcon('chevronRight', 14)}
                </button>`
              : ''
          }
        </div>
        ${subsHtml}
      </div>`;
    })
    .join('');

  moodsEl.innerHTML = data.moods
    .map((mood) => {
      const isActive = state.view === 'mood' && state.activeMoodId === mood.id;
      return `<button
        class="mood-pill ${isActive ? 'is-active' : ''}"
        type="button"
        data-mood-select="${escapeHtml(mood.id)}"
      >
        ${renderIcon(mood.icon, 13)}
        <span>${escapeHtml(mood.label)}</span>
      </button>`;
    })
    .join('');

  categoriesEl.querySelectorAll('[data-cat-select]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const catId = btn.dataset.catSelect;
      state.openCategories.add(catId);
      callbacks.onNavigateCategory(catId, null);
    });
  });

  categoriesEl.querySelectorAll('[data-cat-toggle]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const catId = btn.dataset.catToggle;
      if (state.openCategories.has(catId)) state.openCategories.delete(catId);
      else state.openCategories.add(catId);
      renderSidebar(data, state, callbacks);
    });
  });

  categoriesEl.querySelectorAll('[data-sub-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      callbacks.onNavigateCategory(btn.dataset.catId, btn.dataset.subId);
    });
  });

  moodsEl.querySelectorAll('[data-mood-select]').forEach((btn) => {
    btn.addEventListener('click', () => {
      callbacks.onNavigateMood(btn.dataset.moodSelect);
    });
  });
}
