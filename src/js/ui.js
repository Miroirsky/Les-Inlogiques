/**
 * Rendu du site public v2 :
 * - Hero éditorial + rangée personnalisée « Pour toi » + rangées triées par l'algorithme local
 * - Vues Catégorie (avec sélecteur de tri), Humeur, Ma Liste et Le Labo (propositions & votes)
 * - Panneau latéral droit en Split-View (notes 5★, réactions rapides, Ma Liste, mention Déniché par)
 * - Modale « Suggérer une pépite » (formulaire 30s + bouton « + Plus de détails »)
 */

import { renderIcon } from './icons.js';
import {
  applyDynamicAccent,
  escapeHtml,
  formatDateFr,
  getCategoryById,
  getEmbedUrl,
  getFeaturedItems,
  getItemsByCategory,
  getItemsByMood,
  getPublishedItems,
  getSimilarItems,
  getSubcategoryById,
  resolveAssetUrl
} from './content.js';
import {
  getCardSmartHint,
  getForYouItems,
  getLocalFavorites,
  getUserItemRating,
  getUserItemReactions,
  isItemFavorite,
  recordItemOpened,
  sortItemsForUser
} from './recommender.js';
import {
  QUICK_REACTIONS,
  deleteLabSuggestion,
  deleteMemberAccount,
  fetchAllProfiles,
  fetchLabSuggestions,
  fetchUserProfile,
  getGlobalStats,
  getItemPublicStats,
  isAdminUser,
  isEmailAuthenticatedUser,
  rateCatalogItem,
  saveAuthorCatalogOptionalFields,
  saveCloudCatalog,
  submitLabSuggestion,
  toggleFavoriteItem,
  toggleItemReaction,
  updateLabSuggestion,
  updateMemberProfile,
  voteLabSuggestion
} from './social.js';
import { auth } from './firebase.js';

let heroInterval = null;

export function stopHeroRotation() {
  if (heroInterval) {
    clearInterval(heroInterval);
    heroInterval = null;
  }
}

function getCardRatioClass(format) {
  if (format === '1:1') return 'card--1-1';
  if (format === '3:4') return 'card--3-4';
  return 'card--16-9';
}

function getGridRatioClass(format) {
  if (format === '1:1') return 'catalog-grid--1-1';
  if (format === '3:4') return 'catalog-grid--3-4';
  return '';
}

export function renderCardHtml(item, category, state) {
  const format = category?.cardFormat || '16:9';
  const ratioClass = getCardRatioClass(format);
  const sub = getSubcategoryById(category, item.subcategoryId);
  const isSelected = state?.openItemSlug === item.slug;
  const smartHint = getCardSmartHint(item, getGlobalStats());

  return `<button class="card ${ratioClass} ${isSelected ? 'is-selected' : ''}" type="button" data-open-item="${escapeHtml(item.slug)}">
    <div class="card-media">
      <img src="${escapeHtml(resolveAssetUrl(item.image))}" alt="${escapeHtml(item.title)}" loading="lazy" />
      ${item.rating ? `<span class="card-rating-pill">${escapeHtml(item.rating)}</span>` : ''}
      ${smartHint ? `<span class="card-hint-pill">${escapeHtml(smartHint)}</span>` : ''}
    </div>
    <div class="card-body">
      <h3 class="card-title">${escapeHtml(item.title)}</h3>
      <p class="card-tagline">${escapeHtml(item.tagline)}</p>
      <div class="card-meta-row">
        ${sub ? `<span>${escapeHtml(sub.name)}</span>` : `<span>${escapeHtml(category?.name || '')}</span>`}
        ${item.badges?.pricing ? `<span>· ${escapeHtml(item.badges.pricing)}</span>` : ''}
      </div>
    </div>
  </button>`;
}

export function renderHomeView(container, data, state, callbacks) {
  stopHeroRotation();
  const stats = getGlobalStats();
  const featured = getFeaturedItems(data);
  if (state.heroIndex >= featured.length) state.heroIndex = 0;

  const currentHero = featured[state.heroIndex];
  if (currentHero && !state.openItemSlug) {
    applyDynamicAccent(currentHero.accentColor || data.site.defaultAccent);
  }

  const heroHtml = currentHero ? renderHeroHtml(data, currentHero, featured, state.heroIndex) : '';

  // Rangée intelligente « Pour toi » tout en haut
  const forYouItems = getForYouItems(getPublishedItems(data), stats, 8);
  const forYouRowHtml =
    forYouItems.length > 0
      ? `<section class="content-row" aria-label="Pour toi">
          <div class="row-header">
            <div class="row-heading">
              <h2 class="row-title">Pour toi</h2>
              <span class="row-subtitle">Sélection intelligente adaptée à tes découvertes et aux notes des amis.</span>
            </div>
            <div class="row-header-actions">
              <button class="icon-btn icon-btn--ghost" type="button" data-scroll-row="foryou" data-dir="-1" aria-label="Défiler à gauche">
                ${renderIcon('chevronLeft', 16)}
              </button>
              <button class="icon-btn icon-btn--ghost" type="button" data-scroll-row="foryou" data-dir="1" aria-label="Défiler à droite">
                ${renderIcon('chevronRight', 16)}
              </button>
            </div>
          </div>
          <div class="row-track" data-track-id="foryou">
            ${forYouItems
              .map((item) => {
                const cat = getCategoryById(data, item.categoryId);
                return renderCardHtml(item, { ...cat, cardFormat: '16:9' }, state);
              })
              .join('')}
          </div>
        </section>`
      : '';

  // Rangées par catégorie (ordre des catégories défini par l'admin, pépites triées par l'algorithme)
  const rowsHtml = data.categories
    .map((cat) => {
      const rawItems = getItemsByCategory(data, cat.id);
      if (rawItems.length === 0) return '';
      const items = sortItemsForUser(rawItems, 'auto', stats);
      return `<section class="content-row" aria-label="${escapeHtml(cat.name)}">
        <div class="row-header">
          <div class="row-heading">
            <h2 class="row-title">${escapeHtml(cat.name)}</h2>
            <span class="row-subtitle">${escapeHtml(cat.description || '')}</span>
          </div>
          <div class="row-header-actions">
            <button class="icon-btn icon-btn--ghost" type="button" data-scroll-row="${escapeHtml(cat.id)}" data-dir="-1" aria-label="Défiler à gauche">
              ${renderIcon('chevronLeft', 16)}
            </button>
            <button class="icon-btn icon-btn--ghost" type="button" data-scroll-row="${escapeHtml(cat.id)}" data-dir="1" aria-label="Défiler à droite">
              ${renderIcon('chevronRight', 16)}
            </button>
            <button class="row-link" type="button" data-goto-cat="${escapeHtml(cat.id)}">Tout voir</button>
          </div>
        </div>
        <div class="row-track" data-track-id="${escapeHtml(cat.id)}">
          ${items.map((item) => renderCardHtml(item, cat, state)).join('')}
        </div>
      </section>`;
    })
    .join('');

  container.innerHTML = `${heroHtml}<div class="rows-container">${forYouRowHtml}${rowsHtml}</div>`;
  bindHomeInteractions(container, data, state, featured, callbacks);

  if (featured.length > 1) {
    heroInterval = setInterval(() => {
      if (state.view !== 'home' || state.openItemSlug) return;
      state.heroIndex = (state.heroIndex + 1) % featured.length;
      updateHeroInPlace(container, data, state, featured, callbacks);
    }, 9000);
  }
}

function renderHeroHtml(data, item, featured, activeIndex) {
  const cat = getCategoryById(data, item.categoryId);
  const sub = getSubcategoryById(cat, item.subcategoryId);
  const pStats = getItemPublicStats(item.id);

  return `<section class="hero" id="hero-banner">
    <div class="hero-bg">
      <img src="${escapeHtml(resolveAssetUrl(item.image))}" alt="${escapeHtml(item.title)}" />
    </div>
    <div class="hero-content">
      <div class="hero-eyebrow">
        ${renderIcon('sparkles', 14)}
        <span>Pépite à la une · ${escapeHtml(cat?.name || '')}${sub ? ` / ${escapeHtml(sub.name)}` : ''}</span>
      </div>
      <h1 class="hero-title">${escapeHtml(item.title)}</h1>
      <p class="hero-tagline">${escapeHtml(item.tagline)}</p>
      <div class="hero-meta">
        ${item.rating ? `<span class="badge badge--accent">${escapeHtml(item.rating)}</span>` : ''}
        ${pStats.count > 0 ? `<span class="badge">${pStats.average.toFixed(1)} ★ (${pStats.count})</span>` : ''}
        ${item.badges?.pricing ? `<span class="badge">${escapeHtml(item.badges.pricing)}</span>` : ''}
        ${item.badges?.language ? `<span class="badge">${escapeHtml(item.badges.language)}</span>` : ''}
      </div>
      <div class="hero-actions">
        <a class="btn btn--primary" href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer" data-hero-visit="${escapeHtml(item.id)}">
          <span>Découvrir</span>
          ${renderIcon('external', 15)}
        </a>
        <button class="btn btn--secondary" type="button" data-open-item="${escapeHtml(item.slug)}">
          <span>Voir la fiche</span>
        </button>
      </div>
    </div>
    ${
      featured.length > 1
        ? `<div class="hero-controls">
            <div class="hero-dots" role="tablist" aria-label="Pépites à la une">
              ${featured
                .map(
                  (f, idx) => `<button
                    class="hero-dot ${idx === activeIndex ? 'is-active' : ''}"
                    type="button"
                    data-hero-dot="${idx}"
                    aria-label="Afficher ${escapeHtml(f.title)}"
                  ></button>`
                )
                .join('')}
            </div>
            <button class="icon-btn" type="button" data-hero-next="1" title="Pépite suivante" aria-label="Pépite suivante">
              ${renderIcon('chevronRight', 16)}
            </button>
          </div>`
        : ''
    }
  </section>`;
}

function updateHeroInPlace(container, data, state, featured, callbacks) {
  const heroEl = container.querySelector('#hero-banner');
  const nextItem = featured[state.heroIndex];
  if (!heroEl || !nextItem) return;
  if (!state.openItemSlug) {
    applyDynamicAccent(nextItem.accentColor || data.site.defaultAccent);
  }
  heroEl.outerHTML = renderHeroHtml(data, nextItem, featured, state.heroIndex);
  bindHeroEvents(container, data, state, featured, callbacks);
}

function bindHeroEvents(container, data, state, featured, callbacks) {
  const heroEl = container.querySelector('#hero-banner');
  if (!heroEl) return;

  heroEl.querySelector('[data-hero-visit]')?.addEventListener('click', (e) => {
    const id = e.currentTarget.dataset.heroVisit;
    const item = data.items.find((i) => i.id === id);
    if (item) recordItemOpened(item);
  });

  heroEl.querySelector('[data-open-item]')?.addEventListener('click', (e) => {
    callbacks.onOpenItem(e.currentTarget.dataset.openItem);
  });

  heroEl.querySelectorAll('[data-hero-dot]').forEach((dot) => {
    dot.addEventListener('click', () => {
      state.heroIndex = Number(dot.dataset.heroDot);
      updateHeroInPlace(container, data, state, featured, callbacks);
    });
  });

  heroEl.querySelector('[data-hero-next]')?.addEventListener('click', () => {
    state.heroIndex = (state.heroIndex + 1) % featured.length;
    updateHeroInPlace(container, data, state, featured, callbacks);
  });
}

function bindHomeInteractions(container, data, state, featured, callbacks) {
  bindHeroEvents(container, data, state, featured, callbacks);

  container.querySelectorAll('.rows-container [data-open-item]').forEach((card) => {
    card.addEventListener('click', () => callbacks.onOpenItem(card.dataset.openItem));
  });

  container.querySelectorAll('[data-goto-cat]').forEach((btn) => {
    btn.addEventListener('click', () => callbacks.onNavigateCategory(btn.dataset.gotoCat, null));
  });

  container.querySelectorAll('[data-scroll-row]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const track = container.querySelector(`[data-track-id="${btn.dataset.scrollRow}"]`);
      if (!track) return;
      const dir = Number(btn.dataset.dir);
      track.scrollBy({ left: dir * Math.max(320, track.clientWidth * 0.72), behavior: 'smooth' });
    });
  });
}

export function renderCategoryView(container, data, state, callbacks) {
  stopHeroRotation();
  const category = getCategoryById(data, state.activeCategoryId);
  if (!category) {
    callbacks.onNavigateHome();
    return;
  }

  const sub = getSubcategoryById(category, state.activeSubcategoryId);
  const baseItems = getItemsByCategory(data, category.id, state.activeSubcategoryId);
  const allTags = [...new Set(baseItems.flatMap((i) => i.tags || []))].sort();

  const tagFiltered = state.activeTag
    ? baseItems.filter((i) => (i.tags || []).includes(state.activeTag))
    : baseItems;

  const sortedItems = sortItemsForUser(tagFiltered, state.sortMode || 'auto', getGlobalStats());

  if (sortedItems[0]?.accentColor && !state.openItemSlug) {
    applyDynamicAccent(sortedItems[0].accentColor);
  }

  const gridRatioClass = getGridRatioClass(category.cardFormat);

  container.innerHTML = `<section class="catalog-view">
    <header class="catalog-header">
      <div class="catalog-kicker">${sub ? escapeHtml(category.name) : 'Catégorie'} · ${sortedItems.length} pépite${sortedItems.length > 1 ? 's' : ''}</div>
      <h1 class="catalog-title">${escapeHtml(sub ? sub.name : category.name)}</h1>
      <p class="catalog-desc">${escapeHtml(category.description || '')}</p>
    </header>

    <div class="catalog-toolbar">
      <div class="filter-bar" style="margin-bottom:0;" role="group" aria-label="Filtrer par tag">
        <button class="filter-chip ${!state.activeTag ? 'is-active' : ''}" type="button" data-filter-tag="">Tous</button>
        ${allTags
          .map(
            (tag) => `<button class="filter-chip ${state.activeTag === tag ? 'is-active' : ''}" type="button" data-filter-tag="${escapeHtml(tag)}">#${escapeHtml(tag)}</button>`
          )
          .join('')}
      </div>

      <label style="display:flex; align-items:center; gap:8px; font-size:12.5px; color:var(--text-muted);">
        <span>Tri :</span>
        <select id="catalog-sort-select" class="sort-select">
          <option value="auto" ${state.sortMode === 'auto' ? 'selected' : ''}>Pour toi (Auto)</option>
          <option value="rating" ${state.sortMode === 'rating' ? 'selected' : ''}>Mieux notées ★</option>
          <option value="recent" ${state.sortMode === 'recent' ? 'selected' : ''}>Récents</option>
          <option value="alpha" ${state.sortMode === 'alpha' ? 'selected' : ''}>A – Z</option>
        </select>
      </label>
    </div>

    ${
      sortedItems.length > 0
        ? `<div class="catalog-grid ${gridRatioClass}">
            ${sortedItems.map((item) => renderCardHtml(item, category, state)).join('')}
          </div>`
        : `<div class="empty-state">Aucune pépite ne correspond à ce filtre pour le moment.</div>`
    }
  </section>`;

  container.querySelectorAll('[data-open-item]').forEach((card) => {
    card.addEventListener('click', () => callbacks.onOpenItem(card.dataset.openItem));
  });

  container.querySelectorAll('[data-filter-tag]').forEach((chip) => {
    chip.addEventListener('click', () => {
      state.activeTag = chip.dataset.filterTag || null;
      renderCategoryView(container, data, state, callbacks);
    });
  });

  container.querySelector('#catalog-sort-select')?.addEventListener('change', (e) => {
    state.sortMode = e.target.value;
    renderCategoryView(container, data, state, callbacks);
  });
}

export function renderMoodView(container, data, state, callbacks) {
  stopHeroRotation();
  const mood = data.moods.find((m) => m.id === state.activeMoodId);
  if (!mood) {
    callbacks.onNavigateHome();
    return;
  }

  const items = sortItemsForUser(getItemsByMood(data, mood.id), 'auto', getGlobalStats());
  if (items[0]?.accentColor && !state.openItemSlug) applyDynamicAccent(items[0].accentColor);

  container.innerHTML = `<section class="catalog-view">
    <header class="catalog-header">
      <div class="catalog-kicker">Humeur &amp; temps dispo · ${items.length} pépite${items.length > 1 ? 's' : ''}</div>
      <h1 class="catalog-title">${escapeHtml(mood.label)}</h1>
      <p class="catalog-desc">Sélection transversale triée selon tes affinités pour cette envie précise.</p>
    </header>

    ${
      items.length > 0
        ? `<div class="catalog-grid">
            ${items
              .map((item) => {
                const cat = getCategoryById(data, item.categoryId);
                return renderCardHtml(item, { ...cat, cardFormat: '16:9' }, state);
              })
              .join('')}
          </div>`
        : `<div class="empty-state">Aucune pépite associée à cette humeur pour l'instant.</div>`
    }
  </section>`;

  container.querySelectorAll('[data-open-item]').forEach((card) => {
    card.addEventListener('click', () => callbacks.onOpenItem(card.dataset.openItem));
  });
}

export function renderMyListView(container, data, state, callbacks) {
  stopHeroRotation();
  const favIds = new Set(getLocalFavorites());
  const items = getPublishedItems(data).filter((i) => favIds.has(i.id));

  container.innerHTML = `<section class="catalog-view">
    <header class="catalog-header">
      <div class="catalog-kicker">Collection personnelle · ${items.length} pépite${items.length > 1 ? 's' : ''}</div>
      <h1 class="catalog-title">Ma Liste</h1>
      <p class="catalog-desc">Tes pépites mises de côté (${isEmailAuthenticatedUser() ? 'synchronisées avec ton compte' : 'sauvegardées sur cet appareil'}).</p>
    </header>

    ${
      items.length > 0
        ? `<div class="catalog-grid">
            ${items
              .map((item) => {
                const cat = getCategoryById(data, item.categoryId);
                return renderCardHtml(item, { ...cat, cardFormat: '16:9' }, state);
              })
              .join('')}
          </div>`
        : `<div class="empty-state">
            <p style="margin-top:0;">Ta liste est encore vide.</p>
            <p style="font-size:13.5px; color:var(--text-muted);">Clique sur « Ma Liste » dans la fiche d'une pépite pour la retrouver ici à tout moment.</p>
          </div>`
    }
  </section>`;

  container.querySelectorAll('[data-open-item]').forEach((card) => {
    card.addEventListener('click', () => callbacks.onOpenItem(card.dataset.openItem));
  });
}

export async function renderLabView(container, data, state, callbacks) {
  stopHeroRotation();
  container.innerHTML = `<section class="catalog-view">
    <header class="catalog-header" style="display:flex; flex-wrap:wrap; align-items:flex-end; justify-content:space-between; gap:16px;">
      <div>
        <div class="catalog-kicker">Pré-publication communautaire</div>
        <h1 class="catalog-title">Le Labo</h1>
        <p class="catalog-desc">Les trouvailles proposées par les amis en attente de promotion officielle. Testez-les et votez « Pour » ou « Bof » !</p>
      </div>
      <button id="lab-suggest-cta" class="btn btn--primary" type="button">
        ${renderIcon('plus', 15)}
        <span>Suggérer une pépite</span>
      </button>
    </header>
    <div id="lab-content-area"><div class="empty-state">Chargement des propositions du Labo...</div></div>
  </section>`;

  container.querySelector('#lab-suggest-cta')?.addEventListener('click', callbacks.onOpenSuggest);

  const area = container.querySelector('#lab-content-area');
  try {
    const suggestions = await fetchLabSuggestions(true);
    renderLabCards(area, suggestions, data, callbacks);
  } catch (err) {
    area.innerHTML = `<div class="empty-state">${escapeHtml(err.message)}</div>`;
  }
}

function renderLabCards(area, suggestions, data, callbacks) {
  if (!suggestions || suggestions.length === 0) {
    area.innerHTML = `<div class="empty-state">
      <p style="margin-top:0;">Aucune proposition en attente dans Le Labo.</p>
      <p style="font-size:13.5px; color:var(--text-muted);">Soyez le premier à partager une pépite !</p>
    </div>`;
    return;
  }

  const sorted = [...suggestions].sort((a, b) => {
    const scoreA = (a.upCount || 0) - (a.mehCount || 0);
    const scoreB = (b.upCount || 0) - (b.mehCount || 0);
    if (scoreB !== scoreA) return scoreB - scoreA;
    return (b.createdAt || 0) - (a.createdAt || 0);
  });

  const uid = auth.currentUser?.uid || '';
  const admin = isAdminUser();

  area.innerHTML = `<div class="lab-grid">
    ${sorted
      .map((sug) => {
        const cat = getCategoryById(data, sug.categoryId);
        const myVote = uid && sug.voters ? sug.voters[uid] : null;
        const canEdit = admin || (uid && sug.authorUid === uid);
        return `<article class="lab-card">
          <div>
            <div class="catalog-kicker" style="margin-bottom:6px;">
              ${escapeHtml(cat?.name || 'Découverte')} · Proposé par
              <button class="author-link-btn" type="button" data-open-author="${escapeHtml(sug.authorUid || '')}" data-author-name="${escapeHtml(sug.authorName || 'Ami')}">
                ${escapeHtml(sug.authorName || 'Ami')}
              </button>
            </div>
            <h3 style="margin:0 0 6px; font-family:var(--font-display); font-size:26px; font-weight:400;">
              ${escapeHtml(sug.title)}
            </h3>
            <p style="margin:0 0 12px; font-size:13.5px; color:var(--text-secondary);">
              ${escapeHtml(sug.tagline || sug.description || '')}
            </p>
            ${
              sug.tags?.length
                ? `<div style="display:flex; flex-wrap:wrap; gap:5px; margin-bottom:10px;">
                    ${sug.tags.map((t) => `<span class="tag-chip">#${escapeHtml(t)}</span>`).join('')}
                  </div>`
                : ''
            }
          </div>

          <div class="lab-votes-bar">
            <div class="lab-vote-group">
              <button class="lab-vote-btn ${myVote === 'up' ? 'is-up' : ''}" type="button" data-lab-vote="${escapeHtml(sug.id)}" data-choice="up">
                ${renderIcon('thumbUp', 13)}
                <span>Pour (${sug.upCount || 0})</span>
              </button>
              <button class="lab-vote-btn ${myVote === 'meh' ? 'is-meh' : ''}" type="button" data-lab-vote="${escapeHtml(sug.id)}" data-choice="meh">
                ${renderIcon('thumbDown', 13)}
                <span>Bof (${sug.mehCount || 0})</span>
              </button>
            </div>
            <div style="display:flex; gap:6px; align-items:center;">
              ${
                canEdit
                  ? `<button class="icon-btn icon-btn--ghost" type="button" data-edit-sug="${escapeHtml(sug.id)}" title="${admin ? 'Modifier (Admin : tous les champs)' : 'Modifier mes détails (champs non obligatoires)'}">
                      ${renderIcon('edit', 14)}
                    </button>
                    <button class="icon-btn icon-btn--ghost" type="button" data-del-sug="${escapeHtml(sug.id)}" title="Supprimer" style="color:var(--danger);">
                      ${renderIcon('trash', 14)}
                    </button>`
                  : ''
              }
              <a class="btn btn--secondary btn--sm" href="${escapeHtml(sug.url)}" target="_blank" rel="noopener noreferrer">
                <span>Tester</span>
                ${renderIcon('external', 13)}
              </a>
            </div>
          </div>
        </article>`;
      })
      .join('')}
  </div>`;

  area.querySelectorAll('[data-open-author]').forEach((btn) => {
    btn.addEventListener('click', () => {
      callbacks.onOpenUserProfile?.(btn.dataset.openAuthor, btn.dataset.authorName);
    });
  });

  area.querySelectorAll('[data-edit-sug]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = sorted.find((s) => s.id === btn.dataset.editSug);
      if (!target) return;
      openEditPublicationModal(data, { kind: 'lab', record: target }, {
        onToast: callbacks.onToast,
        onSaved: async () => {
          const refreshed = await fetchLabSuggestions(true);
          renderLabCards(area, refreshed, data, callbacks);
        }
      });
    });
  });

  area.querySelectorAll('[data-del-sug]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('Supprimer cette proposition du Labo ?')) return;
      try {
        await deleteLabSuggestion(btn.dataset.delSug);
        callbacks.onToast('Proposition supprimée.', 'info');
        const refreshed = await fetchLabSuggestions(true);
        renderLabCards(area, refreshed, data, callbacks);
      } catch (err) {
        callbacks.onToast(err.message, 'error');
      }
    });
  });

  area.querySelectorAll('[data-lab-vote]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!isEmailAuthenticatedUser()) {
        callbacks.onToast('Connecte-toi avec un compte e-mail pour voter dans Le Labo.', 'info');
        callbacks.onRequireEmailAuth();
        return;
      }
      try {
        await voteLabSuggestion(btn.dataset.labVote, btn.dataset.choice);
        const refreshed = await fetchLabSuggestions(false);
        renderLabCards(area, refreshed, data, callbacks);
      } catch (err) {
        callbacks.onToast(err.message, 'error');
      }
    });
  });
}

/* ==========================================================================
   PANNEAU LATÉRAL DROIT EN SPLIT-VIEW (FICHE DÉTAILLÉE)
   ========================================================================== */

export function openDetailDrawer(data, item, callbacks) {
  const shell = document.getElementById('app-shell');
  const drawerContent = document.getElementById('detail-drawer-content');
  const cat = getCategoryById(data, item.categoryId);
  const sub = getSubcategoryById(cat, item.subcategoryId);
  const embedUrl = getEmbedUrl(item);
  const gallery = Array.isArray(item.gallery) && item.gallery.length > 0 ? item.gallery : [item.image];
  const similar = getSimilarItems(data, item, 4);

  applyDynamicAccent(item.accentColor || data.site.defaultAccent);

  const pStats = getItemPublicStats(item.id);
  const myRating = getUserItemRating(item.id);
  const myReactions = new Set(getUserItemReactions(item.id));
  const isFav = isItemFavorite(item.id);

  const currentUid = auth.currentUser?.uid || '';
  const canEditItem =
    isAdminUser() || (Boolean(currentUid) && item.discoveredByUid === currentUid);

  const badges = [];
  if (item.rating) badges.push(`<span class="badge badge--accent">${renderIcon('star', 12)} ${escapeHtml(item.rating)}</span>`);
  if (item.discoveredBy) {
    badges.push(
      `<span class="badge">Déniché par <button class="author-link-btn" type="button" data-drawer-author-uid="${escapeHtml(item.discoveredByUid || '')}" data-drawer-author-name="${escapeHtml(item.discoveredBy)}">${escapeHtml(item.discoveredBy)}</button></span>`
    );
  }
  if (item.badges?.pricing) badges.push(`<span class="badge">${escapeHtml(item.badges.pricing)}</span>`);
  if (item.badges?.language) badges.push(`<span class="badge">${escapeHtml(item.badges.language)}</span>`);
  if (typeof item.badges?.accountRequired === 'boolean') {
    badges.push(`<span class="badge">${item.badges.accountRequired ? 'Compte requis' : 'Sans compte'}</span>`);
  }
  if (typeof item.badges?.mobileFriendly === 'boolean') {
    badges.push(`<span class="badge">${item.badges.mobileFriendly ? 'Mobile OK' : 'Plutôt desktop'}</span>`);
  }

  let showingEmbed = false;

  function renderHeroMedia(imgSrc) {
    const heroBox = drawerContent.querySelector('#detail-hero-box');
    if (!heroBox) return;
    if (showingEmbed && embedUrl) {
      heroBox.innerHTML = `<iframe src="${escapeHtml(embedUrl)}" title="${escapeHtml(item.title)}" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe>`;
    } else {
      heroBox.innerHTML = `<img src="${escapeHtml(resolveAssetUrl(imgSrc))}" alt="${escapeHtml(item.title)}" /><div class="detail-hero-gradient"></div>`;
    }
  }

  drawerContent.innerHTML = `
    <div style="position:relative;">
      <button id="detail-close-btn" class="icon-btn detail-close" type="button" aria-label="Fermer le panneau">
        ${renderIcon('close', 18)}
      </button>

      <div id="detail-hero-box" class="detail-hero">
        <img src="${escapeHtml(resolveAssetUrl(gallery[0]))}" alt="${escapeHtml(item.title)}" />
        <div class="detail-hero-gradient"></div>
      </div>
    </div>

    ${
      gallery.length > 1
        ? `<div class="detail-gallery-thumbs" style="padding:10px 22px 0;">
            ${gallery
              .map(
                (src, idx) => `<button class="detail-thumb ${idx === 0 ? 'is-active' : ''}" type="button" data-gallery-src="${escapeHtml(src)}">
                  <img src="${escapeHtml(resolveAssetUrl(src))}" alt="Aperçu ${idx + 1}" />
                </button>`
              )
              .join('')}
          </div>`
        : ''
    }

    <div class="detail-body">
      <div class="detail-header">
        <div>
          <div class="catalog-kicker">${escapeHtml(cat?.name || '')}${sub ? ` · ${escapeHtml(sub.name)}` : ''}${item.createdAt ? ` · ${escapeHtml(formatDateFr(item.createdAt))}` : ''}</div>
          <h2 class="detail-title">${escapeHtml(item.title)}</h2>
          <p class="detail-tagline">${escapeHtml(item.tagline)}</p>
        </div>
      </div>

      <div class="detail-actions">
        <a id="detail-visit-link" class="btn btn--primary" href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">
          <span>Ouvrir la pépite</span>
          ${renderIcon('external', 15)}
        </a>
        <button id="detail-fav-btn" class="btn btn--secondary" type="button">
          ${renderIcon(isFav ? 'bookmarkFilled' : 'bookmark', 15)}
          <span>${isFav ? 'Dans Ma Liste' : 'Ma Liste'}</span>
        </button>
        ${
          embedUrl
            ? `<button id="detail-toggle-embed" class="btn btn--secondary btn--sm" type="button">
                ${renderIcon('play', 13)}
                <span>Aperçu</span>
              </button>`
            : ''
        }
        <button id="detail-share-btn" class="icon-btn" type="button" title="Copier le lien partageable">
          ${renderIcon('link', 15)}
        </button>
        ${
          canEditItem
            ? `<button id="detail-edit-pub-btn" class="btn btn--secondary btn--sm" type="button" title="${isAdminUser() ? 'Modifier (Admin : tous les champs)' : 'Modifier mes détails (champs non obligatoires)'}">
                ${renderIcon('edit', 13)}
                <span>Modifier</span>
              </button>`
            : ''
        }
      </div>

      <!-- Bloc Notation 5★ + Réactions rapides -->
      <div class="social-rating-box">
        <div class="stars-row">
          <div class="stars-interactive" role="group" aria-label="Noter sur 5 étoiles">
            ${[1, 2, 3, 4, 5]
              .map(
                (n) => `<button class="star-btn ${n <= (myRating || Math.round(pStats.average)) ? 'is-filled' : ''}" type="button" data-rate-star="${n}" title="Noter ${n}/5">
                  ${renderIcon(n <= (myRating || Math.round(pStats.average)) ? 'starFilled' : 'star', 18)}
                </button>`
              )
              .join('')}
          </div>
          <div class="star-summary">
            ${
              pStats.count > 0
                ? `<strong>${pStats.average.toFixed(1)} ★</strong> (${pStats.count} avis)${myRating ? ` · Ta note : ${myRating}★` : ''}`
                : myRating
                  ? `Ta note : ${myRating}★`
                  : 'Aucune note pour le moment'
            }
          </div>
        </div>
        <div class="reactions-row">
          ${QUICK_REACTIONS.map((r) => {
            const c = pStats.reactions?.[r.id] || 0;
            const active = myReactions.has(r.id);
            return `<button class="reaction-chip ${active ? 'is-active' : ''}" type="button" data-react-id="${r.id}">
              <span>${escapeHtml(r.label)}</span>
              ${c > 0 ? `<span style="opacity:0.75;">${c}</span>` : ''}
            </button>`;
          }).join('')}
        </div>
      </div>

      <div class="detail-badges">${badges.join('')}</div>

      <p class="detail-description">${escapeHtml(item.description)}</p>

      ${
        item.editorialNote
          ? `<div class="editorial-box">
              <div class="editorial-box-label">Pourquoi c'est inlogique</div>
              <p>« ${escapeHtml(item.editorialNote)} »</p>
            </div>`
          : ''
      }

      ${
        item.tags?.length
          ? `<div class="detail-tags">${item.tags.map((t) => `<span class="tag-chip">#${escapeHtml(t)}</span>`).join('')}</div>`
          : ''
      }

      ${
        similar.length > 0
          ? `<section class="detail-similar">
              <h3 class="detail-similar-title">Pépites similaires</h3>
              <div class="similar-grid">
                ${similar
                  .map((sim) => {
                    const simCat = getCategoryById(data, sim.categoryId);
                    return `<button class="similar-card" type="button" data-open-similar="${escapeHtml(sim.slug)}">
                      <img src="${escapeHtml(resolveAssetUrl(sim.image))}" alt="${escapeHtml(sim.title)}" loading="lazy" />
                      <div class="similar-card-body">
                        <div class="similar-card-title">${escapeHtml(sim.title)}</div>
                        <div class="similar-card-meta">${escapeHtml(simCat?.name || '')}</div>
                      </div>
                    </button>`;
                  })
                  .join('')}
              </div>
            </section>`
          : ''
      }
    </div>
  `;

  shell.classList.add('detail-open');

  // Surbrillance de la carte active à gauche sans recharger la page
  document.querySelectorAll('.card[data-open-item]').forEach((card) => {
    card.classList.toggle('is-selected', card.dataset.openItem === item.slug);
  });

  drawerContent.querySelector('#detail-close-btn')?.addEventListener('click', callbacks.onClose);

  drawerContent.querySelector('[data-drawer-author-name]')?.addEventListener('click', (e) => {
    const b = e.currentTarget;
    callbacks.onOpenUserProfile?.(b.dataset.drawerAuthorUid, b.dataset.drawerAuthorName);
  });

  drawerContent.querySelector('#detail-edit-pub-btn')?.addEventListener('click', () => {
    openEditPublicationModal(data, { kind: 'catalog', record: item }, {
      onToast: callbacks.onToast,
      onSaved: () => {
        callbacks.onRefreshApp?.();
        openDetailDrawer(data, item, callbacks);
      }
    });
  });

  // Signal fort pour l'algorithme local : clic sur Ouvrir la pépite
  drawerContent.querySelector('#detail-visit-link')?.addEventListener('click', () => {
    recordItemOpened(item);
  });

  // Ma Liste (Favoris)
  drawerContent.querySelector('#detail-fav-btn')?.addEventListener('click', async () => {
    const added = await toggleFavoriteItem(item);
    callbacks.onToast(
      added ? `« ${item.title} » ajouté à Ma Liste.` : `Retiré de Ma Liste.`,
      'success'
    );
    callbacks.onRefreshSidebar?.();
    openDetailDrawer(data, item, callbacks);
  });

  // Notation 5★
  drawerContent.querySelectorAll('[data-rate-star]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!isEmailAuthenticatedUser()) {
        callbacks.onToast('Connecte-toi avec un compte e-mail pour noter une pépite.', 'info');
        callbacks.onRequireEmailAuth();
        return;
      }
      try {
        const stars = Number(btn.dataset.rateStar);
        await rateCatalogItem(item, stars);
        callbacks.onToast(`Note de ${stars}/5 enregistrée !`, 'success');
        openDetailDrawer(data, item, callbacks);
      } catch (err) {
        callbacks.onToast(err.message, 'error');
      }
    });
  });

  // Réactions rapides en 1 clic
  drawerContent.querySelectorAll('[data-react-id]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!isEmailAuthenticatedUser()) {
        callbacks.onToast('Connecte-toi avec un compte e-mail pour réagir.', 'info');
        callbacks.onRequireEmailAuth();
        return;
      }
      try {
        await toggleItemReaction(item, btn.dataset.reactId);
        openDetailDrawer(data, item, callbacks);
      } catch (err) {
        callbacks.onToast(err.message, 'error');
      }
    });
  });

  drawerContent.querySelectorAll('[data-gallery-src]').forEach((btn) => {
    btn.addEventListener('click', () => {
      showingEmbed = false;
      drawerContent.querySelectorAll('[data-gallery-src]').forEach((b) => b.classList.remove('is-active'));
      btn.classList.add('is-active');
      renderHeroMedia(btn.dataset.gallerySrc);
    });
  });

  drawerContent.querySelector('#detail-toggle-embed')?.addEventListener('click', (e) => {
    showingEmbed = !showingEmbed;
    e.currentTarget.querySelector('span').textContent = showingEmbed ? 'Couverture' : 'Aperçu';
    renderHeroMedia(gallery[0]);
  });

  drawerContent.querySelector('#detail-share-btn')?.addEventListener('click', async () => {
    const shareUrl = `${window.location.origin}${window.location.pathname}#/item/${encodeURIComponent(item.slug)}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      callbacks.onToast('Lien copié dans le presse-papiers !', 'success');
    } catch {
      callbacks.onToast(shareUrl, 'info');
    }
  });

  drawerContent.querySelectorAll('[data-open-similar]').forEach((btn) => {
    btn.addEventListener('click', () => callbacks.onOpenItem(btn.dataset.openSimilar));
  });
}

export function closeDetailDrawer() {
  const shell = document.getElementById('app-shell');
  const drawerContent = document.getElementById('detail-drawer-content');
  shell?.classList.remove('detail-open');
  if (drawerContent) drawerContent.innerHTML = '';
  document.querySelectorAll('.card.is-selected').forEach((c) => c.classList.remove('is-selected'));
}

/* ==========================================================================
   MODALE « SUGGÉRER UNE PÉPITE » (Formulaire rapide + « + Plus de détails »)
   ========================================================================== */

export function openSuggestModal(data, callbacks) {
  if (!isEmailAuthenticatedUser()) {
    callbacks.onToast('Connecte-toi avec un compte e-mail pour proposer une pépite.', 'info');
    callbacks.onRequireEmailAuth();
    return;
  }

  const overlay = document.getElementById('suggest-modal-overlay');
  const modal = document.getElementById('suggest-modal');
  let showExtra = false;

  function renderForm() {
    const firstCat = data.categories[0];
    modal.innerHTML = `
      <button id="suggest-close-btn" class="icon-btn icon-btn--ghost detail-close" type="button" aria-label="Fermer">
        ${renderIcon('close', 18)}
      </button>
      <div class="catalog-kicker">Partager une trouvaille · Le Labo</div>
      <h2 class="detail-title" style="font-size:32px; margin-bottom:4px;">Suggérer une pépite</h2>
      <p class="detail-tagline" style="font-size:13.5px; margin-bottom:18px;">
        Ta proposition apparaîtra dans <strong>Le Labo</strong> avant d'être promue dans la sélection officielle.
      </p>

      <form id="suggest-form">
        <div class="field">
          <label for="sug-url">Lien de la pépite *</label>
          <input id="sug-url" name="url" type="url" required placeholder="https://..." />
        </div>

        <div class="editor-grid-2" style="display:grid; grid-template-columns:1fr 1fr; gap:12px;">
          <div class="field">
            <label for="sug-title">Titre *</label>
            <input id="sug-title" name="title" type="text" required maxlength="110" placeholder="Ex. Neal.fun" />
          </div>
          <div class="field">
            <label for="sug-cat">Catégorie suggérée</label>
            <select id="sug-cat" name="categoryId">
              ${data.categories.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`).join('')}
            </select>
          </div>
        </div>

        <div class="field">
          <label for="sug-tagline">Pourquoi c'est une pépite ? *</label>
          <textarea id="sug-tagline" name="tagline" rows="2" required maxlength="320" placeholder="En une ou deux phrases complices : qu'est-ce qui rend ce lien génial ?"></textarea>
        </div>

        <button id="sug-toggle-extra" class="btn btn--ghost btn--sm" type="button" style="margin-bottom:12px;">
          ${showExtra ? '− Masquer les détails supplémentaires' : '+ Plus de détails (tags, humeurs, image...)'}
        </button>

        <div id="sug-extra-fields" ${showExtra ? '' : 'hidden'}>
          <div class="editor-grid-2" style="display:grid; grid-template-columns:1fr 1fr; gap:12px;">
            <div class="field">
              <label for="sug-subcat">Sous-catégorie</label>
              <select id="sug-subcat" name="subcategoryId">
                <option value="">Aucune</option>
                ${(firstCat?.subcategories || []).map((s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)}</option>`).join('')}
              </select>
            </div>
            <div class="field">
              <label for="sug-tags">Tags (séparés par des virgules)</label>
              <input id="sug-tags" name="tags" type="text" placeholder="gratuit, créatif, multijoueur" />
            </div>
          </div>

          <div class="field">
            <label for="sug-image">URL d'une image d'aperçu (optionnel)</label>
            <input id="sug-image" name="image" type="url" placeholder="https://..." />
          </div>

          <div class="field">
            <label>Humeurs correspondantes</label>
            <div style="display:flex; flex-wrap:wrap; gap:8px; margin-top:4px;">
              ${data.moods
                .map(
                  (m) => `<label class="mood-pill" style="cursor:pointer;">
                    <input type="checkbox" name="mood" value="${escapeHtml(m.id)}" style="accent-color:var(--accent);" />
                    <span>${escapeHtml(m.label)}</span>
                  </label>`
                )
                .join('')}
            </div>
          </div>
        </div>

        <button id="sug-submit-btn" class="btn btn--primary" type="submit" style="width:100%; margin-top:8px;">
          Envoyer dans Le Labo
        </button>
      </form>
    `;

    modal.querySelector('#suggest-close-btn')?.addEventListener('click', () => {
      overlay.hidden = true;
    });

    modal.querySelector('#sug-toggle-extra')?.addEventListener('click', () => {
      showExtra = !showExtra;
      const extraBox = modal.querySelector('#sug-extra-fields');
      const toggleBtn = modal.querySelector('#sug-toggle-extra');
      extraBox.hidden = !showExtra;
      toggleBtn.textContent = showExtra
        ? '− Masquer les détails supplémentaires'
        : '+ Plus de détails (tags, humeurs, image...)';
    });

    modal.querySelector('#sug-cat')?.addEventListener('change', (e) => {
      const cat = getCategoryById(data, e.target.value);
      const subSel = modal.querySelector('#sug-subcat');
      if (subSel) {
        subSel.innerHTML = `<option value="">Aucune</option>${(cat?.subcategories || [])
          .map((s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)}</option>`)
          .join('')}`;
      }
    });

    modal.querySelector('#suggest-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.currentTarget);
      const submitBtn = modal.querySelector('#sug-submit-btn');
      submitBtn.disabled = true;

      try {
        const moods = fd.getAll('mood').map(String);
        const tags = String(fd.get('tags') || '')
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean);

        await submitLabSuggestion({
          url: fd.get('url'),
          title: fd.get('title'),
          tagline: fd.get('tagline'),
          categoryId: fd.get('categoryId'),
          subcategoryId: fd.get('subcategoryId'),
          tags,
          moods,
          image: fd.get('image')
        });

        overlay.hidden = true;
        callbacks.onToast('Pépite envoyée dans Le Labo ! Merci pour la découverte.', 'success');
        callbacks.onSubmitted?.();
      } catch (err) {
        callbacks.onToast(err.message, 'error');
      } finally {
        submitBtn.disabled = false;
      }
    });
  }

  overlay.hidden = false;
  renderForm();

  overlay.onclick = (e) => {
    if (e.target === overlay) overlay.hidden = true;
  };
}

/* ==========================================================================
   MODALE D'ÉDITION D'UNE PUBLICATION :
   - Auteur : uniquement les champs NON obligatoires (les obligatoires sont verrouillés 🔒)
   - Admin (nigan.midi@gmail.com) : TOUS les champs (obligatoires + non obligatoires)
   ========================================================================== */

export function openEditPublicationModal(data, { kind, record }, callbacks) {
  const admin = isAdminUser();
  const uid = auth.currentUser?.uid || '';
  const isAuthor =
    kind === 'lab' ? record.authorUid === uid : record.discoveredByUid === uid;

  if (!admin && !isAuthor) {
    callbacks.onToast?.('Vous ne pouvez modifier que vos propres publications.', 'error');
    return;
  }

  const overlay = document.getElementById('suggest-modal-overlay');
  const modal = document.getElementById('suggest-modal');
  const selectedCat = getCategoryById(data, record.categoryId) || data.categories[0];
  const lockAttr = admin ? '' : 'disabled';
  const lockClass = admin ? '' : 'field-locked';

  modal.innerHTML = `
    <button id="editpub-close-btn" class="icon-btn icon-btn--ghost detail-close" type="button" aria-label="Fermer">
      ${renderIcon('close', 18)}
    </button>
    <div class="catalog-kicker">${admin ? 'Édition Administrateur (Tous droits)' : 'Modifier ma publication'}</div>
    <h2 class="detail-title" style="font-size:30px; margin-bottom:4px;">${escapeHtml(record.title)}</h2>
    <p class="detail-tagline" style="font-size:13px; margin-bottom:16px;">
      ${
        admin
          ? 'En tant qu’administrateur, vous pouvez modifier tous les champs.'
          : 'Les champs obligatoires (lien, titre, catégorie, accroche) sont verrouillés 🔒. Vous pouvez librement enrichir tous les détails complémentaires.'
      }
    </p>

    <form id="editpub-form">
      <div class="field">
        <label for="ep-url">Lien de la pépite ${admin ? '*' : '🔒'}</label>
        <input id="ep-url" class="${lockClass}" name="url" type="url" required value="${escapeHtml(record.url || '')}" ${lockAttr} />
      </div>

      <div class="editor-grid-2" style="display:grid; grid-template-columns:1fr 1fr; gap:12px;">
        <div class="field">
          <label for="ep-title">Titre ${admin ? '*' : '🔒'}</label>
          <input id="ep-title" class="${lockClass}" name="title" type="text" required value="${escapeHtml(record.title || '')}" ${lockAttr} />
        </div>
        <div class="field">
          <label for="ep-cat">Catégorie ${admin ? '' : '🔒'}</label>
          <select id="ep-cat" class="${lockClass}" name="categoryId" ${lockAttr}>
            ${data.categories.map((c) => `<option value="${escapeHtml(c.id)}" ${c.id === record.categoryId ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
          </select>
        </div>
      </div>

      <div class="field">
        <label for="ep-tagline">Accroche principale ${admin ? '*' : '🔒'}</label>
        <input id="ep-tagline" class="${lockClass}" name="tagline" type="text" required value="${escapeHtml(record.tagline || '')}" ${lockAttr} />
      </div>

      <hr style="border:0; border-top:1px solid var(--border-subtle); margin:16px 0;" />

      <div class="field">
        <label for="ep-desc">Description complémentaire (optionnel)</label>
        <textarea id="ep-desc" name="description" rows="3">${escapeHtml(record.description || '')}</textarea>
      </div>

      <div class="editor-grid-2" style="display:grid; grid-template-columns:1fr 1fr; gap:12px;">
        <div class="field">
          <label for="ep-subcat">Sous-catégorie (optionnel)</label>
          <select id="ep-subcat" name="subcategoryId">
            <option value="">Aucune</option>
            ${(selectedCat?.subcategories || []).map((s) => `<option value="${escapeHtml(s.id)}" ${s.id === record.subcategoryId ? 'selected' : ''}>${escapeHtml(s.name)}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label for="ep-tags">Tags (séparés par des virgules)</label>
          <input id="ep-tags" name="tags" type="text" value="${escapeHtml((record.tags || []).join(', '))}" />
        </div>
      </div>

      <div class="field">
        <label for="ep-image">URL d'image d'aperçu (optionnel)</label>
        <input id="ep-image" name="image" type="text" value="${escapeHtml(record.image || '')}" />
      </div>

      <div class="editor-grid-2" style="display:grid; grid-template-columns:1fr 1fr; gap:12px;">
        <div class="field">
          <label for="ep-pricing">Tarif (Gratuit / Freemium...)</label>
          <input id="ep-pricing" name="pricing" type="text" value="${escapeHtml(record.badges?.pricing || 'Gratuit')}" />
        </div>
        <div class="field">
          <label for="ep-lang">Langue (FR, EN...)</label>
          <input id="ep-lang" name="language" type="text" value="${escapeHtml(record.badges?.language || 'FR / EN')}" />
        </div>
      </div>

      <div style="display:flex; flex-wrap:wrap; gap:10px; margin-bottom:14px;">
        <label class="mood-pill" style="cursor:pointer;">
          <input id="ep-account" type="checkbox" ${record.badges?.accountRequired ? 'checked' : ''} style="accent-color:var(--accent);" />
          <span>Compte requis</span>
        </label>
        <label class="mood-pill" style="cursor:pointer;">
          <input id="ep-mobile" type="checkbox" ${record.badges?.mobileFriendly !== false ? 'checked' : ''} style="accent-color:var(--accent);" />
          <span>Mobile OK</span>
        </label>
      </div>

      <div class="field">
        <label>Humeurs correspondantes</label>
        <div style="display:flex; flex-wrap:wrap; gap:8px; margin-top:4px;">
          ${data.moods
            .map(
              (m) => `<label class="mood-pill" style="cursor:pointer;">
                <input type="checkbox" name="mood" value="${escapeHtml(m.id)}" ${(record.moods || []).includes(m.id) ? 'checked' : ''} style="accent-color:var(--accent);" />
                <span>${escapeHtml(m.label)}</span>
              </label>`
            )
            .join('')}
        </div>
      </div>

      <button id="ep-submit-btn" class="btn btn--primary" type="submit" style="width:100%; margin-top:10px;">
        Enregistrer les modifications
      </button>
    </form>
  `;

  overlay.hidden = false;

  modal.querySelector('#editpub-close-btn')?.addEventListener('click', () => {
    overlay.hidden = true;
  });

  modal.querySelector('#ep-cat')?.addEventListener('change', (e) => {
    const cat = getCategoryById(data, e.target.value);
    const subSel = modal.querySelector('#ep-subcat');
    if (subSel) {
      subSel.innerHTML = `<option value="">Aucune</option>${(cat?.subcategories || [])
        .map((s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)}</option>`)
        .join('')}`;
    }
  });

  modal.querySelector('#editpub-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const submitBtn = modal.querySelector('#ep-submit-btn');
    submitBtn.disabled = true;

    const tags = modal
      .querySelector('#ep-tags')
      .value.split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    const moods = [...modal.querySelectorAll('input[name="mood"]:checked')].map((el) => el.value);
    const badges = {
      pricing: modal.querySelector('#ep-pricing').value.trim(),
      language: modal.querySelector('#ep-lang').value.trim(),
      accountRequired: modal.querySelector('#ep-account').checked,
      mobileFriendly: modal.querySelector('#ep-mobile').checked
    };

    const changes = {
      subcategoryId: modal.querySelector('#ep-subcat').value,
      description: modal.querySelector('#ep-desc').value.trim(),
      tags,
      moods,
      image: modal.querySelector('#ep-image').value.trim(),
      badges
    };

    if (admin) {
      changes.url = modal.querySelector('#ep-url').value.trim();
      changes.title = modal.querySelector('#ep-title').value.trim();
      changes.categoryId = modal.querySelector('#ep-cat').value;
      changes.tagline = modal.querySelector('#ep-tagline').value.trim();
    }

    try {
      if (kind === 'lab') {
        await updateLabSuggestion(record.id, changes);
      } else {
        // Mise à jour locale de l'objet catalogue
        Object.assign(record, changes);
        if (admin) {
          await saveCloudCatalog(data);
        } else {
          await saveAuthorCatalogOptionalFields(record, changes);
        }
      }
      overlay.hidden = true;
      callbacks.onToast?.('Modifications enregistrées !', 'success');
      await callbacks.onSaved?.();
    } catch (err) {
      callbacks.onToast?.(err.message, 'error');
    } finally {
      submitBtn.disabled = false;
    }
  });

  overlay.onclick = (e) => {
    if (e.target === overlay) overlay.hidden = true;
  };
}

/* ==========================================================================
   ANNUAIRE DES MEMBRES & PROFIL UTILISATEUR (PUBLICATIONS + SUPPRESSION COMPTE)
   ========================================================================== */

function getInitials(name) {
  const s = String(name || 'M').trim();
  const parts = s.split(/\s+/);
  return parts.length >= 2
    ? (parts[0][0] + parts[1][0]).toUpperCase()
    : s.slice(0, 2).toUpperCase();
}

export async function renderMembersView(container, data, state, callbacks) {
  stopHeroRotation();
  container.innerHTML = `<section class="catalog-view">
    <header class="catalog-header">
      <div class="catalog-kicker">Communauté</div>
      <h1 class="catalog-title">Membres</h1>
      <p class="catalog-desc">Sélectionnez un utilisateur pour voir son profil et toutes les pépites qu'il a publiées.</p>
    </header>
    <div style="margin-bottom:22px; max-width:380px;">
      <input id="members-search-inp" type="search" placeholder="Rechercher un membre..." style="width:100%; padding:10px 14px; border-radius:var(--radius-sm); background:var(--bg-surface); border:1px solid var(--border-medium);" />
    </div>
    <div id="members-list-area"><div class="empty-state">Chargement des membres...</div></div>
  </section>`;

  const area = container.querySelector('#members-list-area');
  const searchInp = container.querySelector('#members-search-inp');

  const [profiles, labList] = await Promise.all([
    fetchAllProfiles(true),
    fetchLabSuggestions(false).catch(() => [])
  ]);

  // Fusionne les profils Firestore avec d'éventuels auteurs référencés dans le catalogue ou Le Labo
  const memberMap = new Map();
  for (const p of profiles) {
    memberMap.set(p.uid, {
      uid: p.uid,
      displayName: p.displayName || 'Membre',
      email: p.email || '',
      bio: p.bio || '',
      isAdmin: Boolean(p.isAdmin)
    });
  }
  for (const sug of labList) {
    if (sug.authorUid && !memberMap.has(sug.authorUid)) {
      memberMap.set(sug.authorUid, {
        uid: sug.authorUid,
        displayName: sug.authorName || 'Ami',
        email: '',
        bio: ''
      });
    }
  }
  for (const item of getPublishedItems(data)) {
    if (item.discoveredBy) {
      const key = item.discoveredByUid || `name:${item.discoveredBy}`;
      if (!memberMap.has(key)) {
        memberMap.set(key, {
          uid: item.discoveredByUid || '',
          displayName: item.discoveredBy,
          email: '',
          bio: ''
        });
      }
    }
  }

  const allMembers = [...memberMap.values()];
  const admin = isAdminUser();

  function drawList(q = '') {
    const queryLower = q.trim().toLowerCase();
    const filtered = allMembers.filter((m) => {
      if (!queryLower) return true;
      return (
        m.displayName.toLowerCase().includes(queryLower) ||
        (admin && m.email.toLowerCase().includes(queryLower))
      );
    });

    if (filtered.length === 0) {
      area.innerHTML = `<div class="empty-state">Aucun membre trouvé.</div>`;
      return;
    }

    area.innerHTML = `<div class="members-grid">
      ${filtered
        .map((m) => {
          const catCount = getPublishedItems(data).filter(
            (i) =>
              (m.uid && i.discoveredByUid === m.uid) ||
              i.discoveredBy?.toLowerCase() === m.displayName.toLowerCase()
          ).length;
          const labCount = m.uid
            ? labList.filter((s) => s.authorUid === m.uid).length
            : 0;

          return `<button class="member-card" type="button" data-member-uid="${escapeHtml(m.uid)}" data-member-name="${escapeHtml(m.displayName)}">
            <span class="member-avatar-lg">${escapeHtml(getInitials(m.displayName))}</span>
            <span style="min-width:0; flex:1;">
              <span style="display:block; font-size:15px; font-weight:600; color:var(--text-primary);">
                ${escapeHtml(m.displayName)} ${m.isAdmin ? '<span class="badge badge--accent" style="font-size:10px; padding:1px 7px;">Admin</span>' : ''}
              </span>
              ${admin && m.email ? `<span style="display:block; font-size:11.5px; color:var(--text-muted);">${escapeHtml(m.email)}</span>` : ''}
              <span style="display:block; font-size:12px; color:var(--text-secondary); margin-top:3px;">
                ${catCount} pépite${catCount > 1 ? 's' : ''} officielle${catCount > 1 ? 's' : ''} · ${labCount} dans Le Labo
              </span>
            </span>
          </button>`;
        })
        .join('')}
    </div>`;

    area.querySelectorAll('[data-member-name]').forEach((card) => {
      card.addEventListener('click', () => {
        callbacks.onOpenUserProfile(card.dataset.memberUid, card.dataset.memberName);
      });
    });
  }

  searchInp?.addEventListener('input', () => drawList(searchInp.value));
  drawList('');
}

export async function renderUserProfileView(container, data, state, callbacks) {
  stopHeroRotation();
  const targetUid = state.profileUid || '';
  const fallbackName = state.profileName || 'Membre';

  container.innerHTML = `<section class="catalog-view"><div class="empty-state">Chargement du profil...</div></section>`;

  const [profileDoc, labList] = await Promise.all([
    targetUid ? fetchUserProfile(targetUid) : Promise.resolve(null),
    fetchLabSuggestions(true).catch(() => [])
  ]);

  const displayName = profileDoc?.displayName || fallbackName;
  const bio = profileDoc?.bio || '';
  const email = profileDoc?.email || '';
  const currentUid = auth.currentUser?.uid || '';
  const admin = isAdminUser();
  const isSelf = Boolean(targetUid && currentUid === targetUid);
  const canEditProfile = isSelf || (admin && Boolean(targetUid));
  const canDeleteAccount =
    Boolean(targetUid) &&
    ((admin && !isSelf) || (isSelf && !admin));

  const publishedCatalogItems = getPublishedItems(data).filter(
    (item) =>
      (targetUid && item.discoveredByUid === targetUid) ||
      (item.discoveredBy && item.discoveredBy.toLowerCase() === displayName.toLowerCase())
  );

  const userLabItems = targetUid
    ? labList.filter((s) => s.authorUid === targetUid)
    : labList.filter((s) => (s.authorName || '').toLowerCase() === displayName.toLowerCase());

  container.innerHTML = `<section class="catalog-view">
    <div style="margin-bottom:16px;">
      <button id="profile-back-members" class="btn btn--ghost btn--sm" type="button">
        ${renderIcon('chevronLeft', 14)}
        <span>Tous les membres</span>
      </button>
    </div>

    <div class="profile-hero-card">
      <div class="profile-hero-main">
        <span class="profile-avatar-xl">${escapeHtml(getInitials(displayName))}</span>
        <div>
          <div class="catalog-kicker">Profil membre</div>
          <h1 class="catalog-title" style="font-size:38px; margin-bottom:4px;">${escapeHtml(displayName)}</h1>
          ${(admin || isSelf) && email ? `<div style="font-size:12.5px; color:var(--text-muted); margin-bottom:6px;">${escapeHtml(email)}</div>` : ''}
          <p style="margin:0; font-size:14px; color:var(--text-secondary); max-width:520px;">
            ${escapeHtml(bio || "Aucune bio renseignée pour l'instant.")}
          </p>
        </div>
      </div>

      <div style="display:flex; flex-wrap:wrap; gap:10px;">
        ${
          canEditProfile
            ? `<button id="profile-edit-btn" class="btn btn--secondary btn--sm" type="button">
                ${renderIcon('edit', 13)}
                <span>Modifier le profil</span>
              </button>`
            : ''
        }
        ${
          canDeleteAccount
            ? `<button id="profile-delete-account-btn" class="btn btn--sm" type="button" style="background:rgba(248,113,113,0.14); border:1px solid rgba(248,113,113,0.4); color:#fecaca;">
                ${renderIcon('trash', 13)}
                <span>${admin && !isSelf ? 'Supprimer ce compte' : 'Supprimer mon compte'}</span>
              </button>`
            : ''
        }
      </div>
    </div>

    <div style="margin-bottom:38px;">
      <h2 class="row-title" style="margin-bottom:14px;">
        Pépites publiées au catalogue (${publishedCatalogItems.length})
      </h2>
      ${
        publishedCatalogItems.length > 0
          ? `<div class="catalog-grid">
              ${publishedCatalogItems
                .map((item) => {
                  const cat = getCategoryById(data, item.categoryId);
                  return renderCardHtml(item, { ...cat, cardFormat: '16:9' }, state);
                })
                .join('')}
            </div>`
          : `<div class="empty-state" style="padding:28px;">Aucune pépite promue dans le catalogue officiel pour le moment.</div>`
      }
    </div>

    <div>
      <h2 class="row-title" style="margin-bottom:14px;">
        Propositions dans Le Labo (${userLabItems.length})
      </h2>
      <div id="profile-lab-area"></div>
    </div>
  </section>`;

  const labArea = container.querySelector('#profile-lab-area');
  if (userLabItems.length === 0) {
    labArea.innerHTML = `<div class="empty-state" style="padding:28px;">Aucune proposition en cours dans Le Labo.</div>`;
  } else {
    renderLabCards(labArea, userLabItems, data, {
      ...callbacks,
      onOpenUserProfile: callbacks.onOpenUserProfile
    });
  }

  container.querySelector('#profile-back-members')?.addEventListener('click', () => {
    callbacks.onNavigateMembers();
  });

  container.querySelectorAll('[data-open-item]').forEach((card) => {
    card.addEventListener('click', () => callbacks.onOpenItem(card.dataset.openItem));
  });

  container.querySelector('#profile-edit-btn')?.addEventListener('click', async () => {
    const nextName = prompt('Pseudo affiché :', displayName);
    if (nextName === null) return;
    const nextBio = prompt('Courte bio (optionnelle) :', bio);
    if (nextBio === null) return;
    try {
      await updateMemberProfile(targetUid, { displayName: nextName, bio: nextBio });
      state.profileName = nextName.trim() || displayName;
      callbacks.onToast('Profil mis à jour !', 'success');
      renderUserProfileView(container, data, state, callbacks);
    } catch (err) {
      callbacks.onToast(err.message, 'error');
    }
  });

  container.querySelector('#profile-delete-account-btn')?.addEventListener('click', async () => {
    const msg =
      admin && !isSelf
        ? `Supprimer définitivement le compte de « ${displayName} » ? Son profil et ses propositions du Labo seront supprimés, et son accès sera immédiatement révoqué.`
        : 'Supprimer définitivement votre compte Les Inlogiques et vos propositions en cours ?';
    if (!confirm(msg)) return;
    try {
      await deleteMemberAccount(targetUid, { removeLabSuggestions: true });
      callbacks.onToast(`Le compte de « ${displayName} » a été supprimé.`, 'info');
      callbacks.onNavigateMembers();
    } catch (err) {
      callbacks.onToast(err.message, 'error');
    }
  });
}
