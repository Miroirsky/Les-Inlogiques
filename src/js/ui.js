/**
 * Rendu du site public :
 * - Hero éditorial (carrousel + accent dynamique)
 * - Rangées horizontales Netflix avec formats de cartes mixtes (16:9 / 1:1 / 3:4)
 * - Vues dédiées Catégorie / Sous-catégorie / Humeur avec filtres par tags
 * - Modale fiche détaillée (galerie, aperçu YouTube, avis éditorial, pépites similaires)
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
  getSimilarItems,
  getSubcategoryById,
  resolveAssetUrl
} from './content.js';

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

export function renderCardHtml(item, category) {
  const format = category?.cardFormat || '16:9';
  const ratioClass = getCardRatioClass(format);
  const sub = getSubcategoryById(category, item.subcategoryId);

  return `<button class="card ${ratioClass}" type="button" data-open-item="${escapeHtml(item.slug)}">
    <div class="card-media">
      <img src="${escapeHtml(resolveAssetUrl(item.image))}" alt="${escapeHtml(item.title)}" loading="lazy" />
      ${item.rating ? `<span class="card-rating-pill">${escapeHtml(item.rating)}</span>` : ''}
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
  const featured = getFeaturedItems(data);
  if (state.heroIndex >= featured.length) state.heroIndex = 0;

  const currentHero = featured[state.heroIndex];
  if (currentHero) {
    applyDynamicAccent(currentHero.accentColor || data.site.defaultAccent);
  }

  const heroHtml = currentHero ? renderHeroHtml(data, currentHero, featured, state.heroIndex) : '';

  const rowsHtml = data.categories
    .map((cat) => {
      const items = getItemsByCategory(data, cat.id);
      if (items.length === 0) return '';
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
          ${items.map((item) => renderCardHtml(item, cat)).join('')}
        </div>
      </section>`;
    })
    .join('');

  container.innerHTML = `${heroHtml}<div class="rows-container">${rowsHtml}</div>`;
  bindHomeInteractions(container, data, state, featured, callbacks);

  if (featured.length > 1) {
    heroInterval = setInterval(() => {
      if (state.view !== 'home' || !document.getElementById('detail-modal-overlay').hidden) return;
      state.heroIndex = (state.heroIndex + 1) % featured.length;
      updateHeroInPlace(container, data, state, featured, callbacks);
    }, 9000);
  }
}

function renderHeroHtml(data, item, featured, activeIndex) {
  const cat = getCategoryById(data, item.categoryId);
  const sub = getSubcategoryById(cat, item.subcategoryId);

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
        ${item.badges?.pricing ? `<span class="badge">${escapeHtml(item.badges.pricing)}</span>` : ''}
        ${item.badges?.language ? `<span class="badge">${escapeHtml(item.badges.language)}</span>` : ''}
      </div>
      <div class="hero-actions">
        <a class="btn btn--primary" href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">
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
  applyDynamicAccent(nextItem.accentColor || data.site.defaultAccent);
  heroEl.outerHTML = renderHeroHtml(data, nextItem, featured, state.heroIndex);
  bindHeroEvents(container, data, state, featured, callbacks);
}

function bindHeroEvents(container, data, state, featured, callbacks) {
  const heroEl = container.querySelector('#hero-banner');
  if (!heroEl) return;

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
  const filteredItems = state.activeTag
    ? baseItems.filter((i) => (i.tags || []).includes(state.activeTag))
    : baseItems;

  if (filteredItems[0]?.accentColor) {
    applyDynamicAccent(filteredItems[0].accentColor);
  }

  const gridRatioClass = getGridRatioClass(category.cardFormat);

  container.innerHTML = `<section class="catalog-view">
    <header class="catalog-header">
      <div class="catalog-kicker">${sub ? escapeHtml(category.name) : 'Catégorie'} · ${filteredItems.length} pépite${filteredItems.length > 1 ? 's' : ''}</div>
      <h1 class="catalog-title">${escapeHtml(sub ? sub.name : category.name)}</h1>
      <p class="catalog-desc">${escapeHtml(category.description || '')}</p>
    </header>

    ${
      allTags.length > 0
        ? `<div class="filter-bar" role="group" aria-label="Filtrer par tag">
            <button class="filter-chip ${!state.activeTag ? 'is-active' : ''}" type="button" data-filter-tag="">Tous</button>
            ${allTags
              .map(
                (tag) => `<button class="filter-chip ${state.activeTag === tag ? 'is-active' : ''}" type="button" data-filter-tag="${escapeHtml(tag)}">#${escapeHtml(tag)}</button>`
              )
              .join('')}
          </div>`
        : ''
    }

    ${
      filteredItems.length > 0
        ? `<div class="catalog-grid ${gridRatioClass}">
            ${filteredItems.map((item) => renderCardHtml(item, category)).join('')}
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
}

export function renderMoodView(container, data, state, callbacks) {
  stopHeroRotation();
  const mood = data.moods.find((m) => m.id === state.activeMoodId);
  if (!mood) {
    callbacks.onNavigateHome();
    return;
  }

  const items = getItemsByMood(data, mood.id);
  if (items[0]?.accentColor) applyDynamicAccent(items[0].accentColor);

  container.innerHTML = `<section class="catalog-view">
    <header class="catalog-header">
      <div class="catalog-kicker">Humeur &amp; temps dispo · ${items.length} pépite${items.length > 1 ? 's' : ''}</div>
      <h1 class="catalog-title">${escapeHtml(mood.label)}</h1>
      <p class="catalog-desc">Sélection transversale de pépites calibrées pour cette envie précise.</p>
    </header>

    ${
      items.length > 0
        ? `<div class="catalog-grid">
            ${items
              .map((item) => {
                const cat = getCategoryById(data, item.categoryId);
                return renderCardHtml(item, { ...cat, cardFormat: '16:9' });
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

export function openDetailModal(data, item, callbacks) {
  const overlay = document.getElementById('detail-modal-overlay');
  const modal = document.getElementById('detail-modal');
  const cat = getCategoryById(data, item.categoryId);
  const sub = getSubcategoryById(cat, item.subcategoryId);
  const embedUrl = getEmbedUrl(item);
  const gallery = Array.isArray(item.gallery) && item.gallery.length > 0 ? item.gallery : [item.image];
  const similar = getSimilarItems(data, item, 3);

  applyDynamicAccent(item.accentColor || data.site.defaultAccent);

  const badges = [];
  if (item.rating) badges.push(`<span class="badge badge--accent">${renderIcon('star', 12)} ${escapeHtml(item.rating)}</span>`);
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
    const heroBox = modal.querySelector('#detail-hero-box');
    if (!heroBox) return;
    if (showingEmbed && embedUrl) {
      heroBox.innerHTML = `<iframe src="${escapeHtml(embedUrl)}" title="${escapeHtml(item.title)}" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe>`;
    } else {
      heroBox.innerHTML = `<img src="${escapeHtml(resolveAssetUrl(imgSrc))}" alt="${escapeHtml(item.title)}" /><div class="detail-hero-gradient"></div>`;
    }
  }

  modal.innerHTML = `
    <button id="detail-close-btn" class="icon-btn detail-close" type="button" aria-label="Fermer la fiche">
      ${renderIcon('close', 18)}
    </button>

    <div id="detail-hero-box" class="detail-hero">
      <img src="${escapeHtml(resolveAssetUrl(gallery[0]))}" alt="${escapeHtml(item.title)}" />
      <div class="detail-hero-gradient"></div>
    </div>

    ${
      gallery.length > 1
        ? `<div class="detail-gallery-thumbs">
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
          <div class="catalog-kicker">${escapeHtml(cat?.name || '')}${sub ? ` · ${escapeHtml(sub.name)}` : ''}${item.createdAt ? ` · Ajouté le ${escapeHtml(formatDateFr(item.createdAt))}` : ''}</div>
          <h2 class="detail-title">${escapeHtml(item.title)}</h2>
          <p class="detail-tagline">${escapeHtml(item.tagline)}</p>
        </div>
      </div>

      <div class="detail-actions">
        <a class="btn btn--primary" href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">
          <span>Ouvrir la pépite</span>
          ${renderIcon('external', 15)}
        </a>
        ${
          embedUrl
            ? `<button id="detail-toggle-embed" class="btn btn--secondary" type="button">
                ${renderIcon('play', 14)}
                <span>Aperçu intégré</span>
              </button>`
            : ''
        }
        <button id="detail-share-btn" class="btn btn--secondary" type="button">
          ${renderIcon('link', 14)}
          <span>Copier le lien</span>
        </button>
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

  overlay.hidden = false;
  document.body.style.overflow = 'hidden';

  modal.querySelector('#detail-close-btn')?.addEventListener('click', callbacks.onClose);

  modal.querySelectorAll('[data-gallery-src]').forEach((btn) => {
    btn.addEventListener('click', () => {
      showingEmbed = false;
      modal.querySelectorAll('[data-gallery-src]').forEach((b) => b.classList.remove('is-active'));
      btn.classList.add('is-active');
      renderHeroMedia(btn.dataset.gallerySrc);
    });
  });

  modal.querySelector('#detail-toggle-embed')?.addEventListener('click', (e) => {
    showingEmbed = !showingEmbed;
    e.currentTarget.querySelector('span').textContent = showingEmbed ? 'Voir la couverture' : 'Aperçu intégré';
    renderHeroMedia(gallery[0]);
  });

  modal.querySelector('#detail-share-btn')?.addEventListener('click', async () => {
    const shareUrl = `${window.location.origin}${window.location.pathname}#/item/${encodeURIComponent(item.slug)}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      callbacks.onToast('Lien de la pépite copié dans le presse-papiers !', 'success');
    } catch {
      callbacks.onToast(shareUrl, 'info');
    }
  });

  modal.querySelectorAll('[data-open-similar]').forEach((btn) => {
    btn.addEventListener('click', () => callbacks.onOpenItem(btn.dataset.openSimilar));
  });
}

export function closeDetailModal() {
  const overlay = document.getElementById('detail-modal-overlay');
  const modal = document.getElementById('detail-modal');
  if (!overlay) return;
  overlay.hidden = true;
  if (modal) modal.innerHTML = '';
  document.body.style.overflow = '';
}
