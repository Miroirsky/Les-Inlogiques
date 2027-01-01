/**
 * Éditeur immersif local v2 — Les Inlogiques
 * - Même mise en page que le site public (Sidebar gauche + Hero + Rangées en slide + Split-View à droite)
 * - Drag & Drop complet :
 *    • Glisser une carte vers une catégorie / sous-catégorie de la sidebar ou une rangée pour la reclasser
 *    • Glisser une carte sur le Hero pour l'ajouter aux Pépites à la une (+ réordonner les pastilles du Hero)
 *    • Réordonner les catégories & sous-catégories par Drag & Drop dans la sidebar
 *    • Glisser un fichier image depuis le PC directement sur une carte ou sur la fiche à droite (WebP + couleur d'accent auto)
 * - Panneau droit Split-View : fiche normale avec double-clic pour éditer un texte sur place + bouton « Modifier » complet
 * - Modération en 1 clic du Labo (connecté avec nigan.midi@gmail.com) : Promouvoir (avec mention Déniché par) ou Refuser
 */

import '../../styles/main.css';
import '../../styles/components.css';
import '../../styles/admin.css';

import { renderIcon } from '../icons.js';
import {
  applyDynamicAccent,
  escapeHtml,
  formatDateFr,
  getCategoryById,
  getEmbedUrl,
  getSimilarItems,
  getSubcategoryById,
  loadContentData,
  normalizeData,
  resolveAssetUrl
} from '../content.js';
import { initAuthUI, subscribeAuthState } from '../auth.js';
import { sortItemsForUser } from '../recommender.js';
import {
  deleteLabSuggestion,
  fetchLabSuggestions,
  getGlobalStats,
  isAdminUser
} from '../social.js';
import { ADMIN_EMAIL } from '../firebase.js';
import {
  downloadFallbackFiles,
  getStoredDirectoryHandle,
  isFileSystemAccessSupported,
  pickProjectDirectory,
  readContentJsonFromDisk,
  saveProjectToDisk,
  verifyPermission
} from './fs-storage.js';
import { processDroppedImage, slugify } from './image-tools.js';

const AVAILABLE_ICONS = ['gamepad', 'globe', 'wrench', 'book', 'play', 'sparkles', 'zap', 'feather', 'compass', 'smile', 'folder'];

const state = {
  data: null,
  view: 'home', // 'home' | 'category' | 'mood' | 'drafts' | 'lab'
  activeCategoryId: null,
  activeSubcategoryId: null,
  activeMoodId: null,
  heroIndex: 0,
  openCategories: new Set(),
  // Panneau droit Split-View
  drawerType: null, // null | 'item' | 'category'
  selectedItemId: null,
  drawerEditMode: false, // false = fiche normale + double-clic sur place ; true = formulaire complet
  editingCategoryId: null,
  // Drag payload interne
  dragPayload: null, // { kind: 'item' | 'category' | 'subcat' | 'hero', ... }
  // Sauvegarde locale
  isDirty: false,
  dirHandle: null,
  storedHandle: null,
  pendingImages: new Map(),
  previewObjectUrls: new Map(),
  // Modération Labo
  labSuggestions: []
};

let authUi = null;

function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  if (!container) return;
  const el = document.createElement('div');
  el.className = `toast toast--${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => el.remove(), 3800);
}

function resolveAdminImage(src) {
  if (!src) return '';
  if (state.previewObjectUrls.has(src)) return state.previewObjectUrls.get(src);
  return resolveAssetUrl(src);
}

function markDirty(dirty = true) {
  state.isDirty = dirty;
  const dot = document.getElementById('dirty-indicator');
  if (dot) dot.hidden = !dirty;
}

function moveArrayItem(arr, fromIndex, toIndex) {
  if (fromIndex < 0 || toIndex < 0 || fromIndex >= arr.length || toIndex >= arr.length) return;
  const [moved] = arr.splice(fromIndex, 1);
  arr.splice(toIndex, 0, moved);
}

/* ==========================================================================
   GESTION DU DOSSIER PROJET & SAUVEGARDE DISQUE
   ========================================================================== */

function updateFsStatusUi() {
  const statusEl = document.getElementById('fs-status-text');
  const reconnectBtn = document.getElementById('fs-reconnect-btn');
  const pickBtn = document.getElementById('fs-pick-btn');

  if (!isFileSystemAccessSupported()) {
    const isFile = window.location.protocol === 'file:';
    statusEl.textContent = isFile
      ? 'Mode fichier direct (file://) : Sauvegarder télécharge content.json, content.js et vos images.'
      : 'Mode secours (téléchargement JSON/JS/images).';
    statusEl.classList.remove('is-connected');
    reconnectBtn.hidden = true;
    pickBtn.hidden = true;
    return;
  }

  if (state.dirHandle) {
    statusEl.textContent = `Connecté : ${state.dirHandle.name}`;
    statusEl.classList.add('is-connected');
    reconnectBtn.hidden = true;
    pickBtn.textContent = 'Changer de dossier';
  } else if (state.storedHandle) {
    statusEl.textContent = `Dossier mémorisé : ${state.storedHandle.name}`;
    statusEl.classList.remove('is-connected');
    reconnectBtn.hidden = false;
    pickBtn.textContent = 'Autre dossier';
  } else {
    statusEl.textContent = 'Connectez le dossier « Les Inlogiques » pour sauvegarder en 1 clic.';
    statusEl.classList.remove('is-connected');
    reconnectBtn.hidden = true;
    pickBtn.textContent = 'Ouvrir dossier projet';
  }
}

async function connectDirectoryHandle(handle) {
  const granted = await verifyPermission(handle, true);
  if (!granted) {
    showToast("Permission d'accès au dossier refusée.", 'error');
    return;
  }
  try {
    const diskJson = await readContentJsonFromDisk(handle);
    state.dirHandle = handle;
    state.data = normalizeData(diskJson);
    markDirty(false);
    updateFsStatusUi();
    renderAll();
    showToast(`Dossier « ${handle.name} » connecté !`, 'success');
  } catch (err) {
    showToast(`Dossier invalide (public/data/content.json introuvable) : ${err.message}`, 'error');
  }
}

async function handleSave() {
  if (!state.data) return;

  if (!isFileSystemAccessSupported()) {
    downloadFallbackFiles(state.data, state.pendingImages);
    markDirty(false);
    showToast(
      'Fichiers content.json, content.js (et nouvelles images) téléchargés ! Placez-les dans public/data/ et public/assets/images/.',
      'info'
    );
    return;
  }

  if (!state.dirHandle) {
    try {
      const handle = await pickProjectDirectory();
      const granted = await verifyPermission(handle, true);
      if (!granted) {
        showToast("Sauvegarde annulée : permission d'écriture refusée.", 'error');
        return;
      }
      state.dirHandle = handle;
      updateFsStatusUi();
    } catch (err) {
      if (err?.name !== 'AbortError') showToast(err.message, 'error');
      return;
    }
  }

  try {
    const result = await saveProjectToDisk(state.dirHandle, state.data, state.pendingImages);
    if (!result?.ok) throw new Error('Échec de sauvegarde.');
    const imgCount = result.writtenImages.length;
    state.pendingImages.clear();
    markDirty(false);
    showToast(
      `Sauvegardé sur disque ! content.json + content.js mis à jour${imgCount ? ` + ${imgCount} image(s) WebP` : ''}.`,
      'success'
    );
  } catch (err) {
    showToast(`Échec de la sauvegarde : ${err.message}`, 'error');
  }
}

/* ==========================================================================
   ÉDITION SUR PLACE PAR DOUBLE-CLIC & DROP D'IMAGE PC SUR CARTE / FICHE
   ========================================================================== */

function makeDoubleClickEditable(el, onCommit, multiline = false) {
  if (!el) return;
  el.classList.add('editable-inline');
  if (!el.getAttribute('title')) {
    el.setAttribute('title', 'Double-cliquer pour modifier sur place');
  }

  el.addEventListener('dblclick', (e) => {
    e.stopPropagation();
    e.preventDefault();
    if (el.getAttribute('contenteditable') === 'true') return;

    const initial = el.textContent;
    el.setAttribute('contenteditable', 'true');
    el.focus();

    const range = document.createRange();
    range.selectNodeContents(el);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);

    const finish = (cancel = false) => {
      el.removeAttribute('contenteditable');
      el.removeEventListener('blur', onBlur);
      el.removeEventListener('keydown', onKey);
      if (cancel) {
        el.textContent = initial;
        return;
      }
      const nextVal = el.textContent.trim();
      if (nextVal !== initial) {
        onCommit(nextVal);
      }
    };

    const onBlur = () => finish(false);
    const onKey = (ke) => {
      if (ke.key === 'Escape') {
        ke.preventDefault();
        finish(true);
      } else if (ke.key === 'Enter' && !multiline && !ke.shiftKey) {
        ke.preventDefault();
        el.blur();
      }
    };

    el.addEventListener('blur', onBlur);
    el.addEventListener('keydown', onKey);
  });
}

async function applyImageFileToItem(item, file) {
  if (!item || !file || !file.type.startsWith('image/')) return;
  try {
    const processed = await processDroppedImage(file, item.slug || item.title);
    state.pendingImages.set(processed.relativePath, processed.blob);
    state.previewObjectUrls.set(processed.relativePath, processed.previewUrl);
    item.image = processed.relativePath;
    if (!Array.isArray(item.gallery) || item.gallery.length === 0) {
      item.gallery = [processed.relativePath];
    } else {
      item.gallery[0] = processed.relativePath;
    }
    item.accentColor = processed.accentColor;
    applyDynamicAccent(processed.accentColor);
    markDirty(true);
    renderAll();
    showToast(
      `Couverture WebP appliquée à « ${item.title} » + couleur d'accent ${processed.accentColor} extraite !`,
      'success'
    );
  } catch (err) {
    showToast(err.message, 'error');
  }
}

/* ==========================================================================
   SIDEBAR GAUCHE (IDENTIQUE AU SITE + DRAG & DROP CATÉGORIES & RECLASSEMENT)
   ========================================================================== */

function renderAdminSidebar() {
  const { data } = state;
  if (!data) return;

  const brandName = document.getElementById('admin-brand-name');
  const brandSlogan = document.getElementById('admin-brand-slogan');
  brandName.textContent = data.site.name;
  brandSlogan.textContent = data.site.slogan;

  document.getElementById('admin-nav-home')?.classList.toggle('is-active', state.view === 'home');
  document.getElementById('admin-nav-drafts')?.classList.toggle('is-active', state.view === 'drafts');
  document.getElementById('admin-nav-lab')?.classList.toggle('is-active', state.view === 'lab');

  const draftsCount = data.items.filter((i) => i.status === 'draft').length;
  document.getElementById('admin-drafts-count').textContent = String(draftsCount);

  const catsContainer = document.getElementById('admin-sidebar-categories');
  catsContainer.innerHTML = data.categories
    .map((cat, catIdx) => {
      const count = data.items.filter((i) => i.categoryId === cat.id).length;
      const hasSubs = Array.isArray(cat.subcategories) && cat.subcategories.length > 0;
      const isOpen = state.openCategories.has(cat.id);
      const isActive =
        state.view === 'category' &&
        state.activeCategoryId === cat.id &&
        !state.activeSubcategoryId;

      const subsHtml = hasSubs
        ? `<div class="nav-sublist">
            ${cat.subcategories
              .map((sub, subIdx) => {
                const subCount = data.items.filter(
                  (i) => i.categoryId === cat.id && i.subcategoryId === sub.id
                ).length;
                const subActive =
                  state.view === 'category' &&
                  state.activeCategoryId === cat.id &&
                  state.activeSubcategoryId === sub.id;
                return `<button
                  class="nav-subitem ${subActive ? 'is-active' : ''}"
                  type="button"
                  draggable="true"
                  data-cat-id="${escapeHtml(cat.id)}"
                  data-sub-id="${escapeHtml(sub.id)}"
                  data-sub-idx="${subIdx}"
                >
                  <span>${escapeHtml(sub.name)}</span>
                  <span class="nav-item-count">${subCount}</span>
                </button>`;
              })
              .join('')}
          </div>`
        : '';

      return `<div class="nav-cat-block ${isOpen ? 'is-open' : ''}" data-cat-idx="${catIdx}" data-drop-cat="${escapeHtml(cat.id)}">
        <div class="nav-cat-row" draggable="true" data-drag-cat-idx="${catIdx}">
          <button
            class="nav-item ${isActive ? 'is-active' : ''}"
            type="button"
            data-cat-select="${escapeHtml(cat.id)}"
          >
            ${renderIcon(cat.icon, 16)}
            <span>${escapeHtml(cat.name)}</span>
            <span class="nav-item-count">${count}</span>
          </button>
          <button class="nav-cat-edit-btn" type="button" data-cat-edit="${escapeHtml(cat.id)}" title="Paramètres de la catégorie">
            ${renderIcon('edit', 13)}
          </button>
          ${
            hasSubs
              ? `<button class="nav-chevron" type="button" data-cat-toggle="${escapeHtml(cat.id)}">
                  ${renderIcon('chevronRight', 14)}
                </button>`
              : ''
          }
        </div>
        ${subsHtml}
      </div>`;
    })
    .join('');

  // Humeurs
  const moodsEl = document.getElementById('admin-sidebar-moods');
  moodsEl.innerHTML = data.moods
    .map((m) => {
      const isActive = state.view === 'mood' && state.activeMoodId === m.id;
      return `<button class="mood-pill ${isActive ? 'is-active' : ''}" type="button" data-mood-id="${escapeHtml(m.id)}" title="Clic : filtrer · Double-clic : renommer">
        ${renderIcon(m.icon, 13)}
        <span>${escapeHtml(m.label)}</span>
      </button>`;
    })
    .join('');

  // Navigation catégorie / sous-catégorie / édition catégorie
  catsContainer.querySelectorAll('[data-cat-select]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const catId = btn.dataset.catSelect;
      state.openCategories.add(catId);
      state.view = 'category';
      state.activeCategoryId = catId;
      state.activeSubcategoryId = null;
      renderAll();
    });
  });

  catsContainer.querySelectorAll('[data-cat-edit]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      openCategoryDrawer(btn.dataset.catEdit);
    });
  });

  catsContainer.querySelectorAll('[data-cat-toggle]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = btn.dataset.catToggle;
      if (state.openCategories.has(id)) state.openCategories.delete(id);
      else state.openCategories.add(id);
      renderAdminSidebar();
    });
  });

  catsContainer.querySelectorAll('[data-sub-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.view = 'category';
      state.activeCategoryId = btn.dataset.catId;
      state.activeSubcategoryId = btn.dataset.subId;
      renderAll();
    });

    // Drag & Drop sous-catégories (réordonner OU recevoir une carte de pépite)
    btn.addEventListener('dragstart', (e) => {
      e.stopPropagation();
      state.dragPayload = {
        kind: 'subcat',
        catId: btn.dataset.catId,
        fromIdx: Number(btn.dataset.subIdx)
      };
      btn.classList.add('is-dragging');
    });
    btn.addEventListener('dragend', () => {
      btn.classList.remove('is-dragging');
      state.dragPayload = null;
    });
    btn.addEventListener('dragover', (e) => {
      if (
        state.dragPayload?.kind === 'item' ||
        (state.dragPayload?.kind === 'subcat' && state.dragPayload.catId === btn.dataset.catId)
      ) {
        e.preventDefault();
        e.stopPropagation();
        btn.classList.add('is-drop-target');
      }
    });
    btn.addEventListener('dragleave', () => btn.classList.remove('is-drop-target'));
    btn.addEventListener('drop', (e) => {
      e.preventDefault();
      e.stopPropagation();
      btn.classList.remove('is-drop-target');
      if (state.dragPayload?.kind === 'item') {
        reclassifyItem(state.dragPayload.itemId, btn.dataset.catId, btn.dataset.subId);
      } else if (
        state.dragPayload?.kind === 'subcat' &&
        state.dragPayload.catId === btn.dataset.catId
      ) {
        const cat = getCategoryById(data, btn.dataset.catId);
        moveArrayItem(cat.subcategories, state.dragPayload.fromIdx, Number(btn.dataset.subIdx));
        markDirty(true);
        renderAdminSidebar();
      }
    });
  });

  // Drag & Drop catégories dans la sidebar (réordonner OU recevoir une carte de pépite)
  catsContainer.querySelectorAll('[data-drag-cat-idx]').forEach((row) => {
    const catIdx = Number(row.dataset.dragCatIdx);
    const block = row.closest('[data-drop-cat]');
    const catId = block.dataset.dropCat;

    row.addEventListener('dragstart', () => {
      state.dragPayload = { kind: 'category', fromIdx: catIdx };
      row.classList.add('is-dragging');
    });
    row.addEventListener('dragend', () => {
      row.classList.remove('is-dragging');
      state.dragPayload = null;
    });
    row.addEventListener('dragover', (e) => {
      if (state.dragPayload?.kind === 'category' || state.dragPayload?.kind === 'item') {
        e.preventDefault();
        row.classList.add('is-drop-target');
      }
    });
    row.addEventListener('dragleave', () => row.classList.remove('is-drop-target'));
    row.addEventListener('drop', (e) => {
      e.preventDefault();
      row.classList.remove('is-drop-target');
      if (state.dragPayload?.kind === 'category') {
        moveArrayItem(data.categories, state.dragPayload.fromIdx, catIdx);
        markDirty(true);
        renderAll();
      } else if (state.dragPayload?.kind === 'item') {
        reclassifyItem(state.dragPayload.itemId, catId, null);
      }
    });
  });

  // Humeurs : clic = filtrer, double-clic = renommer (vide = supprimer)
  moodsEl.querySelectorAll('[data-mood-id]').forEach((pill) => {
    pill.addEventListener('click', () => {
      state.view = 'mood';
      state.activeMoodId = pill.dataset.moodId;
      renderAll();
    });
    pill.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      const mood = data.moods.find((m) => m.id === pill.dataset.moodId);
      if (!mood) return;
      const next = prompt('Renommer cette humeur (laisser vide pour supprimer) :', mood.label);
      if (next === null) return;
      if (!next.trim()) {
        data.moods = data.moods.filter((m) => m.id !== mood.id);
      } else {
        mood.label = next.trim();
      }
      markDirty(true);
      renderAll();
    });
  });
}

function reclassifyItem(itemId, targetCatId, targetSubId = null) {
  const item = state.data.items.find((i) => i.id === itemId);
  const cat = getCategoryById(state.data, targetCatId);
  if (!item || !cat) return;
  item.categoryId = cat.id;
  item.subcategoryId = targetSubId ?? (cat.subcategories?.[0]?.id || '');
  state.openCategories.add(cat.id);
  markDirty(true);
  renderAll();
  const sub = getSubcategoryById(cat, item.subcategoryId);
  showToast(
    `« ${item.title} » déplacé dans ${cat.name}${sub ? ` / ${sub.name}` : ''}.`,
    'success'
  );
}

/* ==========================================================================
   CARTES DRAGGABLES & ZONE CENTRALE IMMERSIVE (HERO + RANGÉES EN SLIDE)
   ========================================================================== */

function renderAdminCardHtml(item, category) {
  const format = category?.cardFormat || '16:9';
  const ratioClass =
    format === '1:1' ? 'card--1-1' : format === '3:4' ? 'card--3-4' : 'card--16-9';
  const sub = getSubcategoryById(category, item.subcategoryId);
  const isSelected = state.drawerType === 'item' && state.selectedItemId === item.id;
  const isDraft = item.status === 'draft';

  return `<button
    class="card ${ratioClass} ${isSelected ? 'is-selected' : ''}"
    type="button"
    draggable="true"
    data-admin-card="${escapeHtml(item.id)}"
  >
    <div class="card-media">
      <img src="${escapeHtml(resolveAdminImage(item.image))}" alt="${escapeHtml(item.title)}" loading="lazy" />
      ${item.rating ? `<span class="card-rating-pill">${escapeHtml(item.rating)}</span>` : ''}
      ${isDraft ? `<span class="card-draft-pill">Brouillon</span>` : ''}
    </div>
    <div class="card-body">
      <h3 class="card-title">${escapeHtml(item.title || 'Sans titre')}</h3>
      <p class="card-tagline">${escapeHtml(item.tagline || '')}</p>
      <div class="card-meta-row">
        ${sub ? `<span>${escapeHtml(sub.name)}</span>` : `<span>${escapeHtml(category?.name || '')}</span>`}
        ${item.discoveredBy ? `<span>· par ${escapeHtml(item.discoveredBy)}</span>` : ''}
      </div>
    </div>
  </button>`;
}

function bindCardEvents(container) {
  container.querySelectorAll('[data-admin-card]').forEach((card) => {
    const itemId = card.dataset.adminCard;

    card.addEventListener('click', () => {
      openItemDrawer(itemId, false);
    });

    // Drag interne de la carte (vers une catégorie, une rangée ou le Hero)
    card.addEventListener('dragstart', (e) => {
      state.dragPayload = { kind: 'item', itemId };
      e.dataTransfer.effectAllowed = 'move';
      card.classList.add('is-dragging');
    });

    card.addEventListener('dragend', () => {
      card.classList.remove('is-dragging');
      state.dragPayload = null;
    });

    // Drop direct d'un fichier image depuis le PC sur la carte !
    card.addEventListener('dragover', (e) => {
      if (e.dataTransfer?.types?.includes('Files')) {
        e.preventDefault();
        e.stopPropagation();
        card.classList.add('is-file-dragover');
      }
    });
    card.addEventListener('dragleave', () => card.classList.remove('is-file-dragover'));
    card.addEventListener('drop', (e) => {
      const file = e.dataTransfer?.files?.[0];
      if (file && file.type.startsWith('image/')) {
        e.preventDefault();
        e.stopPropagation();
        card.classList.remove('is-file-dragover');
        const item = state.data.items.find((i) => i.id === itemId);
        applyImageFileToItem(item, file);
      }
    });
  });
}

function renderAdminHome(container) {
  const { data } = state;
  const itemMap = new Map(data.items.map((i) => [i.id, i]));
  const featured = data.featuredIds.map((id) => itemMap.get(id)).filter(Boolean);
  const heroList = featured.length > 0 ? featured : data.items.slice(0, 1);
  if (state.heroIndex >= heroList.length) state.heroIndex = 0;
  const currentHero = heroList[state.heroIndex];

  if (currentHero && !state.selectedItemId) {
    applyDynamicAccent(currentHero.accentColor || data.site.defaultAccent);
  }

  const heroHtml = currentHero
    ? `<section class="hero" id="admin-hero-banner">
        <div class="hero-bg">
          <img src="${escapeHtml(resolveAdminImage(currentHero.image))}" alt="${escapeHtml(currentHero.title)}" />
        </div>
        <div class="hero-content">
          <div class="hero-eyebrow">
            ${renderIcon('sparkles', 14)}
            <span>Pépites à la une (Glissez une carte ici pour l'ajouter au Hero)</span>
          </div>
          <h1 class="hero-title">${escapeHtml(currentHero.title)}</h1>
          <p class="hero-tagline">${escapeHtml(currentHero.tagline)}</p>
          <div class="hero-actions">
            <button class="btn btn--primary" type="button" data-hero-edit="${escapeHtml(currentHero.id)}">
              <span>Ouvrir à droite</span>
            </button>
          </div>
        </div>
        <div class="hero-controls">
          <div class="admin-hero-pills">
            ${data.featuredIds
              .map((fid, idx) => {
                const fItem = itemMap.get(fid);
                if (!fItem) return '';
                return `<div class="admin-hero-pill ${idx === state.heroIndex ? 'is-active' : ''}" draggable="true" data-hero-idx="${idx}">
                  <span data-hero-select="${idx}">${idx + 1}. ${escapeHtml(fItem.title)}</span>
                  <button class="admin-hero-pill-remove" type="button" data-hero-remove="${idx}" title="Retirer du Hero">×</button>
                </div>`;
              })
              .join('')}
          </div>
        </div>
      </section>`
    : '';

  // Rangées par catégorie (triées automatiquement par l'algorithme comme sur le vrai site)
  const rowsHtml = data.categories
    .map((cat) => {
      const catItems = sortItemsForUser(
        data.items.filter((i) => i.categoryId === cat.id && i.status !== 'draft'),
        'auto',
        getGlobalStats()
      );
      return `<section class="content-row" data-row-drop-cat="${escapeHtml(cat.id)}">
        <div class="row-header">
          <div class="row-heading">
            <h2 class="row-title">${escapeHtml(cat.name)}</h2>
            <span class="row-subtitle">${escapeHtml(cat.description || '')} · Format ${escapeHtml(cat.cardFormat || '16:9')}</span>
          </div>
          <div class="row-header-actions">
            <button class="icon-btn icon-btn--ghost" type="button" data-scroll-row="${escapeHtml(cat.id)}" data-dir="-1">
              ${renderIcon('chevronLeft', 16)}
            </button>
            <button class="icon-btn icon-btn--ghost" type="button" data-scroll-row="${escapeHtml(cat.id)}" data-dir="1">
              ${renderIcon('chevronRight', 16)}
            </button>
            <button class="row-link" type="button" data-add-in-cat="${escapeHtml(cat.id)}">+ Ajouter ici</button>
            <button class="row-link" type="button" data-edit-cat="${escapeHtml(cat.id)}">Paramètres</button>
          </div>
        </div>
        <div class="row-track" data-track-id="${escapeHtml(cat.id)}">
          ${
            catItems.length > 0
              ? catItems.map((item) => renderAdminCardHtml(item, cat)).join('')
              : `<div class="empty-state" style="width:100%; padding:24px;">Aucune pépite publiée dans ${escapeHtml(cat.name)}. Glissez une carte ici ou cliquez sur « + Ajouter ici ».</div>`
          }
        </div>
      </section>`;
    })
    .join('');

  container.innerHTML = `${heroHtml}<div class="rows-container">${rowsHtml}</div>`;

  // Événements Hero (drop d'une carte pour l'ajouter + réorganisation des pastilles)
  const heroEl = container.querySelector('#admin-hero-banner');
  if (heroEl) {
    heroEl.querySelector('[data-hero-edit]')?.addEventListener('click', (e) => {
      openItemDrawer(e.currentTarget.dataset.heroEdit, false);
    });

    heroEl.addEventListener('dragover', (e) => {
      if (state.dragPayload?.kind === 'item') {
        e.preventDefault();
        heroEl.classList.add('is-drop-target');
      }
    });
    heroEl.addEventListener('dragleave', () => heroEl.classList.remove('is-drop-target'));
    heroEl.addEventListener('drop', (e) => {
      e.preventDefault();
      heroEl.classList.remove('is-drop-target');
      if (state.dragPayload?.kind === 'item') {
        const id = state.dragPayload.itemId;
        if (!data.featuredIds.includes(id)) {
          data.featuredIds.push(id);
          state.heroIndex = data.featuredIds.length - 1;
          markDirty(true);
          renderAll();
          showToast('Pépite ajoutée à la bannière Hero !', 'success');
        } else {
          showToast('Cette pépite est déjà dans le Hero.', 'info');
        }
      }
    });

    heroEl.querySelectorAll('[data-hero-select]').forEach((el) => {
      el.addEventListener('click', () => {
        state.heroIndex = Number(el.dataset.heroSelect);
        renderAdminHome(container);
      });
    });

    heroEl.querySelectorAll('[data-hero-remove]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        data.featuredIds.splice(Number(btn.dataset.heroRemove), 1);
        state.heroIndex = 0;
        markDirty(true);
        renderAdminHome(container);
      });
    });

    heroEl.querySelectorAll('[data-hero-idx]').forEach((pill) => {
      const idx = Number(pill.dataset.heroIdx);
      pill.addEventListener('dragstart', (e) => {
        e.stopPropagation();
        state.dragPayload = { kind: 'hero', fromIdx: idx };
      });
      pill.addEventListener('dragend', () => (state.dragPayload = null));
      pill.addEventListener('dragover', (e) => {
        if (state.dragPayload?.kind === 'hero') e.preventDefault();
      });
      pill.addEventListener('drop', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (state.dragPayload?.kind === 'hero') {
          moveArrayItem(data.featuredIds, state.dragPayload.fromIdx, idx);
          state.heroIndex = idx;
          markDirty(true);
          renderAdminHome(container);
        }
      });
    });
  }

  // Événements rangées (scroll, drop reclassement, ajout rapide, paramètres catégorie)
  container.querySelectorAll('[data-scroll-row]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const track = container.querySelector(`[data-track-id="${btn.dataset.scrollRow}"]`);
      if (!track) return;
      track.scrollBy({
        left: Number(btn.dataset.dir) * Math.max(320, track.clientWidth * 0.72),
        behavior: 'smooth'
      });
    });
  });

  container.querySelectorAll('[data-add-in-cat]').forEach((btn) => {
    btn.addEventListener('click', () => createNewItem(btn.dataset.addInCat));
  });

  container.querySelectorAll('[data-edit-cat]').forEach((btn) => {
    btn.addEventListener('click', () => openCategoryDrawer(btn.dataset.editCat));
  });

  container.querySelectorAll('[data-row-drop-cat]').forEach((sec) => {
    const catId = sec.dataset.rowDropCat;
    sec.addEventListener('dragover', (e) => {
      if (state.dragPayload?.kind === 'item') {
        e.preventDefault();
        sec.classList.add('is-drop-target');
      }
    });
    sec.addEventListener('dragleave', () => sec.classList.remove('is-drop-target'));
    sec.addEventListener('drop', (e) => {
      if (state.dragPayload?.kind === 'item') {
        e.preventDefault();
        sec.classList.remove('is-drop-target');
        reclassifyItem(state.dragPayload.itemId, catId, null);
      }
    });
  });

  bindCardEvents(container);
}

function renderAdminFilteredGrid(container) {
  const { data } = state;
  let title = '';
  let kicker = '';
  let desc = '';
  let items = [];
  let cardFormat = '16:9';

  if (state.view === 'drafts') {
    kicker = 'Préparation';
    title = 'Brouillons';
    desc = 'Ces pépites sont enregistrées localement mais restent invisibles sur le site public tant que leur statut est « Brouillon ».';
    items = data.items.filter((i) => i.status === 'draft');
  } else if (state.view === 'mood') {
    const mood = data.moods.find((m) => m.id === state.activeMoodId);
    kicker = 'Humeur (double-cliquez sur la pastille à gauche pour la renommer)';
    title = mood?.label || 'Humeur';
    items = data.items.filter((i) => (i.moods || []).includes(state.activeMoodId));
  } else if (state.view === 'category') {
    const cat = getCategoryById(data, state.activeCategoryId);
    const sub = getSubcategoryById(cat, state.activeSubcategoryId);
    kicker = `${cat?.name || 'Catégorie'} · Format ${cat?.cardFormat || '16:9'}`;
    title = sub ? sub.name : cat?.name || '';
    desc = cat?.description || '';
    cardFormat = cat?.cardFormat || '16:9';
    items = sortItemsForUser(
      data.items.filter(
        (i) =>
          i.categoryId === state.activeCategoryId &&
          (!state.activeSubcategoryId || i.subcategoryId === state.activeSubcategoryId)
      ),
      'auto',
      getGlobalStats()
    );
  }

  const gridClass =
    cardFormat === '1:1' ? 'catalog-grid--1-1' : cardFormat === '3:4' ? 'catalog-grid--3-4' : '';

  container.innerHTML = `<section class="catalog-view">
    <header class="catalog-header" style="display:flex; flex-wrap:wrap; align-items:flex-end; justify-content:space-between; gap:14px;">
      <div>
        <div class="catalog-kicker">${escapeHtml(kicker)} · ${items.length} fiche${items.length > 1 ? 's' : ''}</div>
        <h1 class="catalog-title">${escapeHtml(title)}</h1>
        ${desc ? `<p class="catalog-desc">${escapeHtml(desc)}</p>` : ''}
      </div>
      <div style="display:flex; gap:8px;">
        ${
          state.view === 'category'
            ? `<button id="grid-edit-cat" class="btn btn--secondary btn--sm" type="button">Paramètres catégorie</button>
               <button id="grid-add-item" class="btn btn--primary btn--sm" type="button">+ Nouvelle pépite ici</button>`
            : `<button id="grid-add-item" class="btn btn--primary btn--sm" type="button">+ Nouvelle pépite</button>`
        }
      </div>
    </header>

    ${
      items.length > 0
        ? `<div class="catalog-grid ${gridClass}">
            ${items
              .map((item) => {
                const cat = getCategoryById(data, item.categoryId);
                return renderAdminCardHtml(item, { ...cat, cardFormat });
              })
              .join('')}
          </div>`
        : `<div class="empty-state">Aucune fiche dans cette vue pour le moment.</div>`
    }
  </section>`;

  container.querySelector('#grid-add-item')?.addEventListener('click', () => {
    createNewItem(state.activeCategoryId, state.activeSubcategoryId);
  });
  container.querySelector('#grid-edit-cat')?.addEventListener('click', () => {
    openCategoryDrawer(state.activeCategoryId);
  });

  bindCardEvents(container);
}

/* ==========================================================================
   MODÉRATION DU LABO (PROMOUVOIR EN 1 CLIC OU REFUSER)
   ========================================================================== */

async function renderAdminLabModeration(container) {
  const adminConnected = isAdminUser();

  container.innerHTML = `<section class="catalog-view">
    <header class="catalog-header" style="display:flex; flex-wrap:wrap; align-items:flex-end; justify-content:space-between; gap:16px;">
      <div>
        <div class="catalog-kicker">Modération communautaire · Compte requis : ${escapeHtml(ADMIN_EMAIL)}</div>
        <h1 class="catalog-title">Le Labo (Propositions d'amis)</h1>
        <p class="catalog-desc">Promouvez les meilleures propositions dans votre sélection officielle (la fiche s'ouvrira à droite prête à peaufiner avec « Déniché par [Pseudo] ») ou retirez-les du Labo.</p>
      </div>
      ${
        !adminConnected
          ? `<button id="lab-admin-login-btn" class="btn btn--primary btn--sm" type="button">Se connecter (${escapeHtml(ADMIN_EMAIL)})</button>`
          : `<span class="badge badge--accent">Connecté en tant qu'admin</span>`
      }
    </header>
    <div id="admin-lab-area"><div class="empty-state">Chargement des propositions...</div></div>
  </section>`;

  container.querySelector('#lab-admin-login-btn')?.addEventListener('click', () => {
    authUi?.openAuthModal('login');
  });

  const area = container.querySelector('#admin-lab-area');
  try {
    state.labSuggestions = await fetchLabSuggestions(true);
    document.getElementById('admin-lab-count').textContent = String(state.labSuggestions.length);

    if (state.labSuggestions.length === 0) {
      area.innerHTML = `<div class="empty-state">Aucune proposition en attente dans Le Labo.</div>`;
      return;
    }

    const sorted = [...state.labSuggestions].sort(
      (a, b) => (b.upCount || 0) - (b.mehCount || 0) - ((a.upCount || 0) - (a.mehCount || 0))
    );

    area.innerHTML = `<div class="lab-grid">
      ${sorted
        .map((sug) => {
          const cat = getCategoryById(state.data, sug.categoryId);
          return `<article class="lab-card">
            <div>
              <div class="catalog-kicker" style="margin-bottom:6px;">
                ${escapeHtml(cat?.name || 'Sans catégorie')} · Proposé par <strong>${escapeHtml(sug.authorName || 'Ami')}</strong>
              </div>
              <h3 style="margin:0 0 6px; font-family:var(--font-display); font-size:26px; font-weight:400;">${escapeHtml(sug.title)}</h3>
              <p style="margin:0 0 10px; font-size:13.5px; color:var(--text-secondary);">${escapeHtml(sug.tagline || '')}</p>
              <div style="font-size:12px; color:var(--text-muted); margin-bottom:10px;">
                Votes des amis : <strong style="color:var(--success);">👍 ${sug.upCount || 0} Pour</strong> · <strong style="color:var(--danger);">👎 ${sug.mehCount || 0} Bof</strong>
              </div>
            </div>
            <div style="display:flex; flex-wrap:wrap; gap:8px; padding-top:12px; border-top:1px solid var(--border-subtle);">
              <button class="btn btn--primary btn--sm" type="button" data-promote-sug="${escapeHtml(sug.id)}">
                ${renderIcon('check', 14)}
                <span>Promouvoir &amp; Éditer</span>
              </button>
              <a class="btn btn--secondary btn--sm" href="${escapeHtml(sug.url)}" target="_blank" rel="noopener">Tester ↗</a>
              <button class="btn btn--danger btn--sm" type="button" data-reject-sug="${escapeHtml(sug.id)}">Refuser</button>
            </div>
          </article>`;
        })
        .join('')}
    </div>`;

    area.querySelectorAll('[data-promote-sug]').forEach((btn) => {
      btn.addEventListener('click', () => promoteSuggestion(btn.dataset.promoteSug));
    });

    area.querySelectorAll('[data-reject-sug]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!isAdminUser()) {
          showToast(`Connectez-vous avec ${ADMIN_EMAIL} en bas à gauche pour supprimer du Labo.`, 'error');
          authUi?.openAuthModal('login');
          return;
        }
        if (!confirm('Supprimer définitivement cette proposition du Labo ?')) return;
        try {
          await deleteLabSuggestion(btn.dataset.rejectSug);
          showToast('Proposition retirée du Labo.', 'info');
          renderAdminLabModeration(container);
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  } catch (err) {
    area.innerHTML = `<div class="empty-state">${escapeHtml(err.message)}</div>`;
  }
}

async function promoteSuggestion(suggestionId) {
  const sug = state.labSuggestions.find((s) => s.id === suggestionId);
  if (!sug) return;

  const baseSlug = slugify(sug.title);
  const exists = state.data.items.some((i) => i.id === baseSlug || i.slug === baseSlug);
  const finalSlug = exists ? `${baseSlug}-${Date.now().toString(36).slice(-3)}` : baseSlug;
  const fallbackCat = state.data.categories[0];
  const cat = getCategoryById(state.data, sug.categoryId) || fallbackCat;

  const promotedItem = {
    id: finalSlug,
    slug: finalSlug,
    title: sug.title,
    tagline: sug.tagline || '',
    description: sug.description || sug.tagline || '',
    editorialNote: '',
    discoveredBy: sug.authorName || 'Ami',
    url: sug.url,
    embedUrl: '',
    categoryId: cat?.id || '',
    subcategoryId: sug.subcategoryId || cat?.subcategories?.[0]?.id || '',
    tags: Array.isArray(sug.tags) ? sug.tags : [],
    moods: Array.isArray(sug.moods) ? sug.moods : [],
    accentColor: state.data.site.defaultAccent || '#E07A5F',
    image: sug.image || 'assets/images/infinite-craft.svg',
    gallery: sug.image ? [sug.image] : [],
    badges: sug.badges || {
      pricing: 'Gratuit',
      language: 'FR / EN',
      accountRequired: false,
      mobileFriendly: true
    },
    rating: 'Pépite',
    status: 'published',
    createdAt: new Date().toISOString().slice(0, 10)
  };

  state.data.items.unshift(promotedItem);
  markDirty(true);

  if (isAdminUser()) {
    try {
      await deleteLabSuggestion(suggestionId);
    } catch {
      // Non bloquant
    }
  }

  state.view = 'home';
  openItemDrawer(promotedItem.id, false);
  renderAll();
  showToast(
    `« ${promotedItem.title} » promu avec mention « Déniché par ${promotedItem.discoveredBy} » ! Pensez à sauvegarder (Ctrl+S).`,
    'success'
  );
}

/* ==========================================================================
   PANNEAU LATÉRAL DROIT EN SPLIT-VIEW (FICHE + DOUBLE-CLIC + FORMULAIRE)
   ========================================================================== */

function createNewItem(catId = null, subId = null) {
  const cat = (catId && getCategoryById(state.data, catId)) || state.data.categories[0];
  const uid = `pepite-${Date.now().toString(36).slice(-5)}`;
  const newItem = {
    id: uid,
    slug: uid,
    title: 'Nouvelle pépite',
    tagline: 'Double-cliquez pour écrire une accroche courte...',
    description: 'Double-cliquez ici pour décrire cette pépite.',
    editorialNote: 'Pourquoi cette trouvaille mérite sa place dans Les Inlogiques...',
    discoveredBy: '',
    url: 'https://',
    embedUrl: '',
    categoryId: cat?.id || '',
    subcategoryId: subId || cat?.subcategories?.[0]?.id || '',
    tags: [],
    moods: [],
    accentColor: state.data.site.defaultAccent || '#E07A5F',
    image: 'assets/images/infinite-craft.svg',
    gallery: [],
    badges: {
      pricing: 'Gratuit',
      language: 'FR',
      accountRequired: false,
      mobileFriendly: true
    },
    rating: 'Pépite',
    status: 'published',
    createdAt: new Date().toISOString().slice(0, 10)
  };

  state.data.items.unshift(newItem);
  markDirty(true);
  openItemDrawer(newItem.id, true);
  renderAll();
}

function openItemDrawer(itemId, editMode = false) {
  state.drawerType = 'item';
  state.selectedItemId = itemId;
  state.drawerEditMode = editMode;
  document.getElementById('app-shell').classList.add('detail-open');
  renderRightDrawer();

  document.querySelectorAll('[data-admin-card]').forEach((c) => {
    c.classList.toggle('is-selected', c.dataset.adminCard === itemId);
  });
}

function openCategoryDrawer(catId) {
  state.drawerType = 'category';
  state.editingCategoryId = catId;
  state.selectedItemId = null;
  document.getElementById('app-shell').classList.add('detail-open');
  renderRightDrawer();
}

function closeRightDrawer() {
  state.drawerType = null;
  state.selectedItemId = null;
  state.editingCategoryId = null;
  document.getElementById('app-shell').classList.remove('detail-open');
  document.getElementById('detail-drawer-content').innerHTML = '';
  document.querySelectorAll('.card.is-selected').forEach((c) => c.classList.remove('is-selected'));
}

function renderRightDrawer() {
  const box = document.getElementById('detail-drawer-content');
  if (!state.drawerType) {
    box.innerHTML = '';
    return;
  }
  if (state.drawerType === 'category') {
    renderCategoryDrawerContent(box);
    return;
  }

  const item = state.data.items.find((i) => i.id === state.selectedItemId);
  if (!item) {
    closeRightDrawer();
    return;
  }

  applyDynamicAccent(item.accentColor || state.data.site.defaultAccent);

  if (state.drawerEditMode) {
    renderItemFullForm(box, item);
  } else {
    renderItemNaturalSheet(box, item);
  }
}

/**
 * Mode 1 du panneau droit : Vraie fiche normale (comme sur le site)
 * + double-clic sur n'importe quel texte pour l'éditer sur place
 * + glisser-déposer d'image sur la couverture
 * + bouton « Modifier » pour tous les champs techniques
 */
function renderItemNaturalSheet(box, item) {
  const cat = getCategoryById(state.data, item.categoryId);
  const sub = getSubcategoryById(cat, item.subcategoryId);
  const embedUrl = getEmbedUrl(item);
  const gallery = Array.isArray(item.gallery) && item.gallery.length > 0 ? item.gallery : [item.image];
  const similar = getSimilarItems(state.data, item, 4);
  const isDraft = item.status === 'draft';
  const isInHero = state.data.featuredIds.includes(item.id);

  box.innerHTML = `
    <div class="admin-drawer-toolbar">
      <div class="admin-drawer-toolbar-left">
        <button id="drawer-toggle-edit" class="btn btn--primary btn--sm" type="button">
          ${renderIcon('edit', 13)}
          <span>Modifier</span>
        </button>
        <button id="drawer-toggle-status" class="btn btn--secondary btn--sm" type="button">
          ${isDraft ? 'Publier' : 'Passer en brouillon'}
        </button>
        <button id="drawer-toggle-hero" class="btn btn--secondary btn--sm" type="button" title="Afficher ou retirer du Hero">
          ${isInHero ? '★ Hero' : '☆ Hero'}
        </button>
      </div>
      <div class="admin-drawer-toolbar-right">
        <button id="drawer-dup-btn" class="icon-btn icon-btn--ghost" type="button" title="Dupliquer">⧉</button>
        <button id="drawer-del-btn" class="icon-btn icon-btn--ghost" type="button" title="Supprimer" style="color:var(--danger);">
          ${renderIcon('trash', 15)}
        </button>
        <button id="drawer-close-btn" class="icon-btn icon-btn--ghost" type="button" title="Fermer">
          ${renderIcon('close', 17)}
        </button>
      </div>
    </div>

    <div id="drawer-hero-drop" class="detail-hero" title="Cliquez ou glissez une image ici pour changer la couverture">
      <img src="${escapeHtml(resolveAdminImage(gallery[0]))}" alt="${escapeHtml(item.title)}" />
      <div class="detail-hero-gradient"></div>
      <input id="drawer-quick-file" type="file" accept="image/*" hidden />
    </div>

    <div class="detail-body">
      <div class="admin-hint-banner">
        Astuce : <strong>double-cliquez</strong> sur un texte ci-dessous pour le modifier sur place, glissez une image sur la couverture, ou cliquez sur <strong>Modifier</strong>.
      </div>

      <div class="detail-header">
        <div style="width:100%;">
          <div class="catalog-kicker">${escapeHtml(cat?.name || '')}${sub ? ` · ${escapeHtml(sub.name)}` : ''}${item.createdAt ? ` · ${escapeHtml(formatDateFr(item.createdAt))}` : ''}</div>
          <h2 id="inline-title" class="detail-title">${escapeHtml(item.title)}</h2>
          <p id="inline-tagline" class="detail-tagline">${escapeHtml(item.tagline)}</p>
        </div>
      </div>

      <div class="detail-actions">
        <a class="btn btn--primary" href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">
          <span>Tester le lien</span>
          ${renderIcon('external', 15)}
        </a>
        ${
          embedUrl
            ? `<span class="badge">Aperçu intégré actif</span>`
            : ''
        }
      </div>

      <div class="detail-badges">
        ${item.rating ? `<span class="badge badge--accent">${renderIcon('star', 12)} ${escapeHtml(item.rating)}</span>` : ''}
        ${item.discoveredBy ? `<span class="badge">Déniché par <strong id="inline-discovered">${escapeHtml(item.discoveredBy)}</strong></span>` : ''}
        ${item.badges?.pricing ? `<span class="badge">${escapeHtml(item.badges.pricing)}</span>` : ''}
        ${item.badges?.language ? `<span class="badge">${escapeHtml(item.badges.language)}</span>` : ''}
      </div>

      <p id="inline-desc" class="detail-description">${escapeHtml(item.description || 'Double-cliquez pour ajouter une description...')}</p>

      <div class="editorial-box">
        <div class="editorial-box-label">Pourquoi c'est inlogique</div>
        <p id="inline-editorial">${escapeHtml(item.editorialNote || 'Double-cliquez pour écrire ton avis complice...')}</p>
      </div>

      ${
        item.tags?.length
          ? `<div class="detail-tags">${item.tags.map((t) => `<span class="tag-chip">#${escapeHtml(t)}</span>`).join('')}</div>`
          : ''
      }

      ${
        similar.length > 0
          ? `<section class="detail-similar">
              <h3 class="detail-similar-title">Pépites similaires (aperçu algo)</h3>
              <div class="similar-grid">
                ${similar
                  .map((sim) => {
                    const simCat = getCategoryById(state.data, sim.categoryId);
                    return `<button class="similar-card" type="button" data-jump-item="${escapeHtml(sim.id)}">
                      <img src="${escapeHtml(resolveAdminImage(sim.image))}" alt="" />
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

  // Édition sur place par double-clic !
  makeDoubleClickEditable(box.querySelector('#inline-title'), (v) => {
    item.title = v || 'Sans titre';
    if (item.slug.startsWith('pepite-')) item.slug = slugify(item.title);
    markDirty(true);
    renderAll();
  });

  makeDoubleClickEditable(box.querySelector('#inline-tagline'), (v) => {
    item.tagline = v;
    markDirty(true);
    renderAll();
  });

  makeDoubleClickEditable(
    box.querySelector('#inline-desc'),
    (v) => {
      item.description = v;
      markDirty(true);
    },
    true
  );

  makeDoubleClickEditable(
    box.querySelector('#inline-editorial'),
    (v) => {
      item.editorialNote = v;
      markDirty(true);
    },
    true
  );

  makeDoubleClickEditable(box.querySelector('#inline-discovered'), (v) => {
    item.discoveredBy = v;
    markDirty(true);
    renderAll();
  });

  // Drop ou clic d'image sur la couverture du panneau droit
  const heroDrop = box.querySelector('#drawer-hero-drop');
  const fileInp = box.querySelector('#drawer-quick-file');
  heroDrop.style.cursor = 'pointer';
  heroDrop.addEventListener('click', () => fileInp.click());
  fileInp.addEventListener('change', () => applyImageFileToItem(item, fileInp.files?.[0]));
  heroDrop.addEventListener('dragover', (e) => {
    if (e.dataTransfer?.types?.includes('Files')) {
      e.preventDefault();
      heroDrop.classList.add('is-file-dragover');
    }
  });
  heroDrop.addEventListener('dragleave', () => heroDrop.classList.remove('is-file-dragover'));
  heroDrop.addEventListener('drop', (e) => {
    e.preventDefault();
    heroDrop.classList.remove('is-file-dragover');
    applyImageFileToItem(item, e.dataTransfer?.files?.[0]);
  });

  // Boutons de la barre supérieure du panneau droit
  box.querySelector('#drawer-toggle-edit').addEventListener('click', () => {
    state.drawerEditMode = true;
    renderRightDrawer();
  });

  box.querySelector('#drawer-toggle-status').addEventListener('click', () => {
    item.status = isDraft ? 'published' : 'draft';
    markDirty(true);
    renderAll();
  });

  box.querySelector('#drawer-toggle-hero').addEventListener('click', () => {
    if (isInHero) {
      state.data.featuredIds = state.data.featuredIds.filter((id) => id !== item.id);
    } else {
      state.data.featuredIds.push(item.id);
    }
    markDirty(true);
    renderAll();
  });

  box.querySelector('#drawer-dup-btn').addEventListener('click', () => {
    const clone = structuredClone(item);
    const sfx = Date.now().toString(36).slice(-4);
    clone.id = `${item.id}-${sfx}`;
    clone.slug = `${item.slug}-${sfx}`;
    clone.title = `${item.title} (copie)`;
    clone.status = 'draft';
    state.data.items.unshift(clone);
    markDirty(true);
    openItemDrawer(clone.id, false);
    renderAll();
    showToast('Pépite dupliquée en brouillon.', 'info');
  });

  box.querySelector('#drawer-del-btn').addEventListener('click', () => {
    if (!confirm(`Supprimer définitivement « ${item.title} » ?`)) return;
    state.data.items = state.data.items.filter((i) => i.id !== item.id);
    state.data.featuredIds = state.data.featuredIds.filter((id) => id !== item.id);
    markDirty(true);
    closeRightDrawer();
    renderAll();
    showToast('Pépite supprimée.', 'info');
  });

  box.querySelector('#drawer-close-btn').addEventListener('click', closeRightDrawer);

  box.querySelectorAll('[data-jump-item]').forEach((btn) => {
    btn.addEventListener('click', () => openItemDrawer(btn.dataset.jumpItem, false));
  });
}

/**
 * Mode 2 du panneau droit : Édition complète de tous les champs techniques
 */
function renderItemFullForm(box, item) {
  const selectedCat = getCategoryById(state.data, item.categoryId);
  const subcats = selectedCat?.subcategories || [];
  const gallery = Array.isArray(item.gallery) ? item.gallery : [];

  box.innerHTML = `
    <div class="admin-drawer-toolbar">
      <div class="admin-drawer-toolbar-left">
        <button id="form-back-sheet" class="btn btn--primary btn--sm" type="button">
          ${renderIcon('check', 14)}
          <span>Voir la fiche</span>
        </button>
      </div>
      <div class="admin-drawer-toolbar-right">
        <button id="form-close-btn" class="icon-btn icon-btn--ghost" type="button">
          ${renderIcon('close', 17)}
        </button>
      </div>
    </div>

    <div class="admin-edit-form">
      <div class="field">
        <label for="f-title">Titre</label>
        <input id="f-title" type="text" value="${escapeHtml(item.title)}" />
      </div>

      <div class="editor-grid-2">
        <div class="field">
          <label for="f-slug">Slug URL (#/item/...)</label>
          <input id="f-slug" type="text" value="${escapeHtml(item.slug)}" />
        </div>
        <div class="field">
          <label for="f-discovered">Déniché par (optionnel)</label>
          <input id="f-discovered" type="text" value="${escapeHtml(item.discoveredBy || '')}" placeholder="Pseudo d'un ami" />
        </div>
      </div>

      <div class="field">
        <label for="f-url">Lien externe (URL)</label>
        <input id="f-url" type="url" value="${escapeHtml(item.url)}" />
      </div>

      <div class="field">
        <label for="f-tagline">Accroche courte</label>
        <input id="f-tagline" type="text" value="${escapeHtml(item.tagline)}" />
      </div>

      <div class="field">
        <label for="f-desc">Description complète</label>
        <textarea id="f-desc" rows="3">${escapeHtml(item.description)}</textarea>
      </div>

      <div class="field">
        <label for="f-editorial">Pourquoi c'est inlogique</label>
        <textarea id="f-editorial" rows="2">${escapeHtml(item.editorialNote || '')}</textarea>
      </div>

      <div class="editor-grid-2">
        <div class="field">
          <label for="f-cat">Catégorie</label>
          <select id="f-cat">
            ${state.data.categories.map((c) => `<option value="${escapeHtml(c.id)}" ${c.id === item.categoryId ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label for="f-subcat">Sous-catégorie</label>
          <select id="f-subcat">
            <option value="">Aucune</option>
            ${subcats.map((s) => `<option value="${escapeHtml(s.id)}" ${s.id === item.subcategoryId ? 'selected' : ''}>${escapeHtml(s.name)}</option>`).join('')}
          </select>
        </div>
      </div>

      <div class="editor-grid-2">
        <div class="field">
          <label for="f-rating">Coup de cœur</label>
          <select id="f-rating">
            <option value="" ${!item.rating ? 'selected' : ''}>Aucun</option>
            <option value="Pépite" ${item.rating === 'Pépite' ? 'selected' : ''}>Pépite</option>
            <option value="Incontournable" ${item.rating === 'Incontournable' ? 'selected' : ''}>Incontournable</option>
          </select>
        </div>
        <div class="field">
          <label for="f-status">Statut</label>
          <select id="f-status">
            <option value="published" ${item.status !== 'draft' ? 'selected' : ''}>Publié</option>
            <option value="draft" ${item.status === 'draft' ? 'selected' : ''}>Brouillon</option>
          </select>
        </div>
      </div>

      <div class="field">
        <label for="f-tags">Tags (séparés par des virgules)</label>
        <input id="f-tags" type="text" value="${escapeHtml((item.tags || []).join(', '))}" />
      </div>

      <div class="field">
        <label>Humeurs associées</label>
        <div class="checkbox-row">
          ${state.data.moods
            .map(
              (m) => `<label class="checkbox-pill">
                <input type="checkbox" data-mood-cb="${escapeHtml(m.id)}" ${(item.moods || []).includes(m.id) ? 'checked' : ''} />
                <span>${escapeHtml(m.label)}</span>
              </label>`
            )
            .join('')}
        </div>
      </div>

      <div class="editor-grid-2" style="margin-top:10px;">
        <div class="field">
          <label for="f-pricing">Tarif (Gratuit / Freemium...)</label>
          <input id="f-pricing" type="text" value="${escapeHtml(item.badges?.pricing || '')}" />
        </div>
        <div class="field">
          <label for="f-lang">Langue</label>
          <input id="f-lang" type="text" value="${escapeHtml(item.badges?.language || '')}" />
        </div>
      </div>

      <div class="checkbox-row" style="margin-bottom:14px;">
        <label class="checkbox-pill">
          <input id="f-account" type="checkbox" ${item.badges?.accountRequired ? 'checked' : ''} />
          <span>Compte requis</span>
        </label>
        <label class="checkbox-pill">
          <input id="f-mobile" type="checkbox" ${item.badges?.mobileFriendly ? 'checked' : ''} />
          <span>Mobile OK</span>
        </label>
      </div>

      <div class="field">
        <label for="f-image">Image de couverture (chemin ou URL externe)</label>
        <div style="display:flex; gap:6px;">
          <input id="f-image" type="text" value="${escapeHtml(item.image || '')}" style="flex:1;" />
          <button id="f-upload-btn" class="btn btn--secondary btn--sm" type="button">Fichier…</button>
          <input id="f-upload-inp" type="file" accept="image/*" hidden />
        </div>
      </div>

      <div class="editor-grid-2">
        <div class="field">
          <label for="f-accent">Couleur d'accent</label>
          <div style="display:flex; gap:8px; align-items:center;">
            <input id="f-accent-picker" type="color" value="${escapeHtml(item.accentColor || '#E07A5F')}" style="width:42px; height:36px; padding:2px;" />
            <input id="f-accent" type="text" value="${escapeHtml(item.accentColor || '#E07A5F')}" />
          </div>
        </div>
        <div class="field">
          <label for="f-embed">Embed URL (optionnel)</label>
          <input id="f-embed" type="url" value="${escapeHtml(item.embedUrl || '')}" />
        </div>
      </div>

      <div class="field">
        <label>Galerie multi-images</label>
        <div style="display:flex; gap:6px;">
          <input id="gal-url" type="text" placeholder="URL d'image..." style="flex:1;" />
          <button id="gal-add-url" class="btn btn--secondary btn--sm" type="button">+ URL</button>
          <button id="gal-add-file" class="btn btn--secondary btn--sm" type="button">+ Fichier</button>
          <input id="gal-file-inp" type="file" accept="image/*" hidden />
        </div>
        <div class="gallery-admin-list">
          ${gallery
            .map(
              (src, idx) => `<div class="gallery-admin-item">
                <img src="${escapeHtml(resolveAdminImage(src))}" alt="" />
                <button class="gallery-admin-remove" type="button" data-del-gal="${idx}">×</button>
              </div>`
            )
            .join('')}
        </div>
      </div>
    </div>
  `;

  const bind = (sel, fn, refreshCenter = false) => {
    box.querySelector(sel)?.addEventListener('input', (e) => {
      fn(e.target.value);
      markDirty(true);
      if (refreshCenter) renderCenterOnly();
    });
  };

  bind('#f-title', (v) => {
    item.title = v;
    if (item.slug.startsWith('pepite-')) {
      item.slug = slugify(v);
      box.querySelector('#f-slug').value = item.slug;
    }
  }, true);
  bind('#f-slug', (v) => (item.slug = slugify(v)));
  bind('#f-discovered', (v) => (item.discoveredBy = v.trim()), true);
  bind('#f-url', (v) => (item.url = v.trim()));
  bind('#f-tagline', (v) => (item.tagline = v), true);
  bind('#f-desc', (v) => (item.description = v));
  bind('#f-editorial', (v) => (item.editorialNote = v));
  bind('#f-embed', (v) => (item.embedUrl = v.trim()));
  bind('#f-image', (v) => (item.image = v.trim()), true);
  bind('#f-pricing', (v) => (item.badges = { ...(item.badges || {}), pricing: v }));
  bind('#f-lang', (v) => (item.badges = { ...(item.badges || {}), language: v }));
  bind('#f-tags', (v) => {
    item.tags = v.split(',').map((t) => t.trim()).filter(Boolean);
  });

  box.querySelector('#f-cat').addEventListener('change', (e) => {
    item.categoryId = e.target.value;
    const cat = getCategoryById(state.data, item.categoryId);
    item.subcategoryId = cat?.subcategories?.[0]?.id || '';
    markDirty(true);
    renderAll();
  });

  box.querySelector('#f-subcat').addEventListener('change', (e) => {
    item.subcategoryId = e.target.value;
    markDirty(true);
    renderCenterOnly();
  });

  box.querySelector('#f-rating').addEventListener('change', (e) => {
    item.rating = e.target.value;
    markDirty(true);
    renderCenterOnly();
  });

  box.querySelector('#f-status').addEventListener('change', (e) => {
    item.status = e.target.value;
    markDirty(true);
    renderAdminSidebar();
    renderCenterOnly();
  });

  box.querySelector('#f-account').addEventListener('change', (e) => {
    item.badges = { ...(item.badges || {}), accountRequired: e.target.checked };
    markDirty(true);
  });

  box.querySelector('#f-mobile').addEventListener('change', (e) => {
    item.badges = { ...(item.badges || {}), mobileFriendly: e.target.checked };
    markDirty(true);
  });

  box.querySelectorAll('[data-mood-cb]').forEach((cb) => {
    cb.addEventListener('change', () => {
      const set = new Set(item.moods || []);
      if (cb.checked) set.add(cb.dataset.moodCb);
      else set.delete(cb.dataset.moodCb);
      item.moods = [...set];
      markDirty(true);
    });
  });

  const syncAccent = (hex) => {
    item.accentColor = hex;
    box.querySelector('#f-accent').value = hex;
    box.querySelector('#f-accent-picker').value = hex;
    applyDynamicAccent(hex);
    markDirty(true);
  };
  box.querySelector('#f-accent-picker').addEventListener('input', (e) => syncAccent(e.target.value));
  box.querySelector('#f-accent').addEventListener('change', (e) => syncAccent(e.target.value));

  const upInp = box.querySelector('#f-upload-inp');
  box.querySelector('#f-upload-btn').addEventListener('click', () => upInp.click());
  upInp.addEventListener('change', () => applyImageFileToItem(item, upInp.files?.[0]));

  box.querySelector('#gal-add-url').addEventListener('click', () => {
    const val = box.querySelector('#gal-url').value.trim();
    if (!val) return;
    item.gallery = [...(item.gallery || []), val];
    markDirty(true);
    renderRightDrawer();
  });

  const galInp = box.querySelector('#gal-file-inp');
  box.querySelector('#gal-add-file').addEventListener('click', () => galInp.click());
  galInp.addEventListener('change', async () => {
    const file = galInp.files?.[0];
    if (!file) return;
    try {
      const p = await processDroppedImage(file, `${item.slug}-gal`);
      state.pendingImages.set(p.relativePath, p.blob);
      state.previewObjectUrls.set(p.relativePath, p.previewUrl);
      item.gallery = [...(item.gallery || []), p.relativePath];
      markDirty(true);
      renderRightDrawer();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  box.querySelectorAll('[data-del-gal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      item.gallery.splice(Number(btn.dataset.delGal), 1);
      markDirty(true);
      renderRightDrawer();
    });
  });

  box.querySelector('#form-back-sheet').addEventListener('click', () => {
    state.drawerEditMode = false;
    renderRightDrawer();
  });

  box.querySelector('#form-close-btn').addEventListener('click', closeRightDrawer);
}

/**
 * Édition rapide d'une catégorie & de ses sous-catégories dans le panneau droit Split-View
 */
function renderCategoryDrawerContent(box) {
  const cat = getCategoryById(state.data, state.editingCategoryId);
  if (!cat) {
    closeRightDrawer();
    return;
  }

  box.innerHTML = `
    <div class="admin-drawer-toolbar">
      <span style="font-size:12.5px; font-weight:700; color:var(--text-secondary);">Paramètres de catégorie</span>
      <div class="admin-drawer-toolbar-right">
        <button id="cat-del-btn" class="icon-btn icon-btn--ghost" type="button" title="Supprimer la catégorie" style="color:var(--danger);">
          ${renderIcon('trash', 15)}
        </button>
        <button id="cat-close-btn" class="icon-btn icon-btn--ghost" type="button">
          ${renderIcon('close', 17)}
        </button>
      </div>
    </div>

    <div class="admin-edit-form">
      <div class="field">
        <label for="c-name">Nom de la catégorie</label>
        <input id="c-name" type="text" value="${escapeHtml(cat.name)}" />
      </div>

      <div class="editor-grid-2">
        <div class="field">
          <label for="c-format">Format des cartes</label>
          <select id="c-format">
            <option value="16:9" ${cat.cardFormat === '16:9' ? 'selected' : ''}>Paysage 16:9</option>
            <option value="1:1" ${cat.cardFormat === '1:1' ? 'selected' : ''}>Carré 1:1</option>
            <option value="3:4" ${cat.cardFormat === '3:4' ? 'selected' : ''}>Vertical 3:4</option>
          </select>
        </div>
        <div class="field">
          <label for="c-icon">Icône</label>
          <select id="c-icon">
            ${AVAILABLE_ICONS.map((ic) => `<option value="${ic}" ${cat.icon === ic ? 'selected' : ''}>${ic}</option>`).join('')}
          </select>
        </div>
      </div>

      <div class="field">
        <label for="c-desc">Description courte</label>
        <input id="c-desc" type="text" value="${escapeHtml(cat.description || '')}" />
      </div>

      <div class="field" style="margin-top:18px;">
        <label>Sous-catégories (aussi réordonnables par Drag &amp; Drop dans la sidebar)</label>
        <div style="display:flex; flex-direction:column; gap:8px; margin-top:6px;">
          ${(cat.subcategories || [])
            .map(
              (sub, idx) => `<div style="display:flex; gap:6px;">
                <input type="text" data-sub-inp="${idx}" value="${escapeHtml(sub.name)}" style="flex:1;" />
                <button class="btn btn--danger btn--sm" type="button" data-sub-del="${idx}">×</button>
              </div>`
            )
            .join('')}
        </div>
        <button id="c-add-sub" class="btn btn--secondary btn--sm" type="button" style="margin-top:10px;">+ Ajouter une sous-catégorie</button>
      </div>
    </div>
  `;

  box.querySelector('#c-name').addEventListener('input', (e) => {
    cat.name = e.target.value;
    markDirty(true);
    renderAdminSidebar();
    renderCenterOnly();
  });

  box.querySelector('#c-format').addEventListener('change', (e) => {
    cat.cardFormat = e.target.value;
    markDirty(true);
    renderCenterOnly();
  });

  box.querySelector('#c-icon').addEventListener('change', (e) => {
    cat.icon = e.target.value;
    markDirty(true);
    renderAdminSidebar();
  });

  box.querySelector('#c-desc').addEventListener('input', (e) => {
    cat.description = e.target.value;
    markDirty(true);
    renderCenterOnly();
  });

  box.querySelectorAll('[data-sub-inp]').forEach((inp) => {
    inp.addEventListener('input', (e) => {
      cat.subcategories[Number(inp.dataset.subInp)].name = e.target.value;
      markDirty(true);
      renderAdminSidebar();
      renderCenterOnly();
    });
  });

  box.querySelectorAll('[data-sub-del]').forEach((btn) => {
    btn.addEventListener('click', () => {
      cat.subcategories.splice(Number(btn.dataset.subDel), 1);
      markDirty(true);
      renderAll();
    });
  });

  box.querySelector('#c-add-sub').addEventListener('click', () => {
    cat.subcategories = cat.subcategories || [];
    cat.subcategories.push({
      id: `sub-${Date.now().toString(36).slice(-4)}`,
      name: 'Nouvelle sous-catégorie'
    });
    state.openCategories.add(cat.id);
    markDirty(true);
    renderAll();
  });

  box.querySelector('#cat-del-btn').addEventListener('click', () => {
    if (!confirm(`Supprimer la catégorie « ${cat.name} » ?`)) return;
    state.data.categories = state.data.categories.filter((c) => c.id !== cat.id);
    markDirty(true);
    closeRightDrawer();
    renderAll();
  });

  box.querySelector('#cat-close-btn').addEventListener('click', closeRightDrawer);
}

/* ==========================================================================
   RENDU GLOBAL & INITIALISATION
   ========================================================================== */

function renderCenterOnly() {
  const mainEl = document.getElementById('main-content');
  if (state.view === 'home') {
    renderAdminHome(mainEl);
  } else if (state.view === 'lab') {
    renderAdminLabModeration(mainEl);
  } else {
    renderAdminFilteredGrid(mainEl);
  }
}

function renderAll() {
  if (!state.data) return;
  renderAdminSidebar();
  renderCenterOnly();
  if (state.drawerType) renderRightDrawer();
}

async function initImmersiveAdmin() {
  const shell = document.getElementById('app-shell');
  const backdrop = document.getElementById('sidebar-backdrop');
  const isMobile = () => window.matchMedia('(max-width: 960px)').matches;

  document.getElementById('sidebar-collapse-btn')?.addEventListener('click', () => {
    if (isMobile()) shell.classList.remove('mobile-sidebar-open');
    else shell.classList.add('sidebar-collapsed');
  });

  document.getElementById('sidebar-expand-btn')?.addEventListener('click', () => {
    if (isMobile()) shell.classList.add('mobile-sidebar-open');
    else shell.classList.remove('sidebar-collapsed');
  });

  backdrop?.addEventListener('click', () => shell.classList.remove('mobile-sidebar-open'));

  // Double-clic sur le nom du site ou le slogan dans la sidebar
  makeDoubleClickEditable(document.getElementById('admin-brand-name'), (v) => {
    if (v) state.data.site.name = v;
    markDirty(true);
  });
  makeDoubleClickEditable(document.getElementById('admin-brand-slogan'), (v) => {
    state.data.site.slogan = v;
    markDirty(true);
  });

  document.getElementById('admin-new-item-btn').addEventListener('click', () => {
    createNewItem(state.view === 'category' ? state.activeCategoryId : null, state.activeSubcategoryId);
  });

  document.getElementById('admin-nav-home').addEventListener('click', () => {
    state.view = 'home';
    state.activeCategoryId = null;
    state.activeSubcategoryId = null;
    renderAll();
  });

  document.getElementById('admin-nav-drafts').addEventListener('click', () => {
    state.view = 'drafts';
    renderAll();
  });

  document.getElementById('admin-nav-lab').addEventListener('click', () => {
    state.view = 'lab';
    renderAll();
  });

  document.getElementById('admin-add-cat-btn').addEventListener('click', () => {
    const id = `cat-${Date.now().toString(36).slice(-4)}`;
    state.data.categories.push({
      id,
      name: 'Nouvelle catégorie',
      icon: 'sparkles',
      description: '',
      cardFormat: '16:9',
      subcategories: []
    });
    markDirty(true);
    openCategoryDrawer(id);
    renderAll();
  });

  document.getElementById('admin-add-mood-btn').addEventListener('click', () => {
    const label = prompt('Nom de la nouvelle humeur :');
    if (!label || !label.trim()) return;
    state.data.moods.push({
      id: slugify(label),
      label: label.trim(),
      icon: 'sparkles'
    });
    markDirty(true);
    renderAdminSidebar();
  });

  // Sauvegarde disque
  document.getElementById('admin-save-btn').addEventListener('click', handleSave);
  document.getElementById('floating-save-btn')?.addEventListener('click', handleSave);

  document.getElementById('fs-pick-btn').addEventListener('click', async () => {
    try {
      const handle = await pickProjectDirectory();
      await connectDirectoryHandle(handle);
    } catch (err) {
      if (err?.name !== 'AbortError') showToast(err.message, 'error');
    }
  });

  document.getElementById('fs-reconnect-btn').addEventListener('click', async () => {
    if (state.storedHandle) await connectDirectoryHandle(state.storedHandle);
  });

  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      handleSave();
    } else if (e.key === 'Escape' && state.drawerType) {
      closeRightDrawer();
    }
  });

  window.addEventListener('beforeunload', (e) => {
    if (state.isDirty) {
      e.preventDefault();
      e.returnValue = '';
    }
  });

  // Auth Firebase en bas de sidebar (pour se connecter avec nigan.midi@gmail.com et modérer Le Labo)
  authUi = initAuthUI(showToast);
  subscribeAuthState(() => {
    if (state.view === 'lab') renderCenterOnly();
  });

  state.storedHandle = await getStoredDirectoryHandle();
  updateFsStatusUi();

  try {
    state.data = await loadContentData();
    applyDynamicAccent(state.data.site.defaultAccent);
    renderAll();

    // Compteur discret des propositions en attente dans Le Labo
    fetchLabSuggestions(false)
      .then((list) => {
        document.getElementById('admin-lab-count').textContent = String(list.length);
      })
      .catch(() => {
        document.getElementById('admin-lab-count').textContent = '0';
      });
  } catch (err) {
    showToast(`Erreur de chargement : ${err.message}`, 'error');
  }
}

initImmersiveAdmin();
