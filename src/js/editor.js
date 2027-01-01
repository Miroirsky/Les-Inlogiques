/**
 * Mode Éditeur intégré — Les Inlogiques
 * Déverrouillé exclusivement lorsque l'utilisateur connecté est nigan.midi@gmail.com.
 * - Même mise en page que le site public (Sidebar + Hero + Rangées en slide + Split-View à droite)
 * - Drag & Drop complet (cartes -> catégories / rangées / Hero, catégories, sous-catégories, images PC -> cartes / couverture)
 * - Double-clic sur place pour éditer les textes + mode « Modifier » complet dans le panneau droit
 * - Modération du Labo en 1 clic (Promouvoir avec « Déniché par » ou Refuser)
 * - Double sauvegarde : Cloud Firestore (meta/catalog) + Fichiers locaux (File System Access API / Export)
 */

import { renderIcon } from './icons.js';
import {
  applyDynamicAccent,
  escapeHtml,
  formatDateFr,
  getCategoryById,
  getEmbedUrl,
  getSimilarItems,
  getSubcategoryById,
  normalizeData,
  resolveAssetUrl
} from './content.js';
import { sortItemsForUser } from './recommender.js';
import {
  deleteLabSuggestion,
  fetchLabSuggestions,
  getGlobalStats,
  isAdminUser,
  saveCloudCatalog
} from './social.js';
import {
  downloadFallbackFiles,
  getStoredDirectoryHandle,
  isFileSystemAccessSupported,
  pickProjectDirectory,
  readContentJsonFromDisk,
  saveProjectToDisk,
  verifyPermission
} from './admin/fs-storage.js';
import { processDroppedImage, slugify } from './admin/image-tools.js';

const AVAILABLE_ICONS = ['gamepad', 'globe', 'wrench', 'book', 'play', 'sparkles', 'zap', 'feather', 'compass', 'smile', 'folder'];

const ed = {
  active: false,
  getData: null,
  setData: null,
  onToast: null,
  view: 'home', // 'home' | 'category' | 'mood' | 'drafts' | 'lab'
  activeCategoryId: null,
  activeSubcategoryId: null,
  activeMoodId: null,
  heroIndex: 0,
  openCategories: new Set(),
  drawerType: null, // null | 'item' | 'category'
  selectedItemId: null,
  drawerEditMode: false,
  editingCategoryId: null,
  dragPayload: null,
  isDirty: false,
  dirHandle: null,
  storedHandle: null,
  pendingImages: new Map(), // relativePath -> Blob
  previewObjectUrls: new Map(), // relativePath -> objectURL
  cloudFallbackDataUrls: new Map(), // relativePath -> compact WebP dataURL
  labSuggestions: [],
  initializedDom: false
};

function resolveEditorImage(src) {
  if (!src) return '';
  if (ed.previewObjectUrls.has(src)) return ed.previewObjectUrls.get(src);
  return resolveAssetUrl(src);
}

function markDirty(dirty = true) {
  ed.isDirty = dirty;
  const dot = document.getElementById('dirty-indicator');
  if (dot) dot.hidden = !dirty;
}

export function isEditorDirty() {
  return ed.isDirty;
}

function moveArrayItem(arr, fromIndex, toIndex) {
  if (fromIndex < 0 || toIndex < 0 || fromIndex >= arr.length || toIndex >= arr.length) return;
  const [moved] = arr.splice(fromIndex, 1);
  arr.splice(toIndex, 0, moved);
}

/* ==========================================================================
   SAUVEGARDE (CLOUD FIRESTORE + FICHIERS LOCAUX)
   ========================================================================== */

function updateFsStatusUi() {
  const statusEl = document.getElementById('fs-status-text');
  const reconnectBtn = document.getElementById('fs-reconnect-btn');
  const pickBtn = document.getElementById('fs-pick-btn');
  if (!statusEl) return;

  if (!isFileSystemAccessSupported()) {
    statusEl.textContent = 'Sauvegarde Cloud active + export fichiers locaux (content.json / .js / images).';
    statusEl.classList.remove('is-connected');
    if (reconnectBtn) reconnectBtn.hidden = true;
    if (pickBtn) {
      pickBtn.hidden = false;
      pickBtn.textContent = 'Exporter fichiers locaux';
    }
    return;
  }

  if (ed.dirHandle) {
    statusEl.textContent = `Cloud + Disque connecté : ${ed.dirHandle.name}`;
    statusEl.classList.add('is-connected');
    reconnectBtn.hidden = true;
    pickBtn.textContent = 'Changer de dossier';
  } else if (ed.storedHandle) {
    statusEl.textContent = `Cloud actif · Dossier mémorisé : ${ed.storedHandle.name}`;
    statusEl.classList.remove('is-connected');
    reconnectBtn.hidden = false;
    pickBtn.textContent = 'Autre dossier';
  } else {
    statusEl.textContent = 'Cloud actif · Liez le dossier local pour mettre à jour Git en 1 clic.';
    statusEl.classList.remove('is-connected');
    reconnectBtn.hidden = true;
    pickBtn.textContent = 'Lier dossier local';
  }
}

async function connectDirectoryHandle(handle) {
  const granted = await verifyPermission(handle, true);
  if (!granted) {
    ed.onToast("Permission d'accès au dossier refusée.", 'error');
    return;
  }
  try {
    const diskJson = await readContentJsonFromDisk(handle);
    ed.dirHandle = handle;
    // Si aucune modification en cours, on charge la version disque ; sinon on garde les modifs prêtes à écrire
    if (!ed.isDirty) {
      ed.setData(normalizeData(diskJson));
    }
    updateFsStatusUi();
    renderEditorAll();
    ed.onToast(`Dossier local « ${handle.name} » connecté !`, 'success');
  } catch (err) {
    ed.onToast(`Dossier invalide (public/data/content.json introuvable) : ${err.message}`, 'error');
  }
}

export async function handleEditorSave() {
  if (!ed.active || !isAdminUser()) return;
  const data = ed.getData();
  if (!data) return;

  let cloudOk = false;
  let diskOk = false;

  // 1. Écriture sur le disque local si un dossier projet est connecté
  if (isFileSystemAccessSupported() && ed.dirHandle) {
    try {
      const res = await saveProjectToDisk(ed.dirHandle, data, ed.pendingImages);
      if (res?.ok) {
        diskOk = true;
        ed.pendingImages.clear();
        ed.cloudFallbackDataUrls.clear();
      }
    } catch (err) {
      ed.onToast(`Erreur écriture disque : ${err.message}`, 'error');
    }
  }

  // 2. Synchronisation Cloud Firestore (meta/catalog) pour publication immédiate
  try {
    const cloudCopy = structuredClone(data);
    // Si des images déposées n'ont pas encore été écrites sur le dépôt Git public,
    // on utilise leur miniature WebP compacte dans la copie Cloud pour affichage immédiat partout
    if (!diskOk && ed.cloudFallbackDataUrls.size > 0) {
      for (const item of cloudCopy.items) {
        if (ed.cloudFallbackDataUrls.has(item.image)) {
          item.image = ed.cloudFallbackDataUrls.get(item.image);
        }
        if (Array.isArray(item.gallery)) {
          item.gallery = item.gallery.map((g) => ed.cloudFallbackDataUrls.get(g) || g);
        }
      }
    }
    await saveCloudCatalog(cloudCopy);
    cloudOk = true;
  } catch {
    // Firestore peut ne pas encore être initialisé
  }

  // 3. Si ouvert en file:// hors-ligne sans Cloud ni dossier lié, déclenche l'export fichiers
  if (!cloudOk && !diskOk) {
    downloadFallbackFiles(data, ed.pendingImages);
    markDirty(false);
    ed.onToast('Fichiers content.json, content.js et images exportés !', 'info');
    return;
  }

  markDirty(false);
  if (cloudOk && diskOk) {
    ed.onToast('Sauvegardé en direct (Cloud Firestore) ET dans les fichiers locaux !', 'success');
  } else if (diskOk) {
    ed.onToast('Fichiers locaux (content.json, content.js et images WebP) mis à jour !', 'success');
  } else if (cloudOk) {
    ed.onToast('Modifications publiées en direct sur le Cloud !', 'success');
  }
}

/* ==========================================================================
   ÉDITION SUR PLACE AU DOUBLE-CLIC & DROP D'IMAGES PC
   ========================================================================== */

function makeDoubleClickEditable(el, onCommit, multiline = false) {
  if (!el || el.dataset.inlineBound === '1') return;
  el.dataset.inlineBound = '1';
  el.classList.add('editable-inline');

  el.addEventListener('dblclick', (e) => {
    if (!ed.active) return;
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
      if (nextVal !== initial) onCommit(nextVal);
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
    ed.pendingImages.set(processed.relativePath, processed.blob);
    ed.previewObjectUrls.set(processed.relativePath, processed.previewUrl);
    ed.cloudFallbackDataUrls.set(processed.relativePath, processed.compactDataUrl);

    item.image = processed.relativePath;
    if (!Array.isArray(item.gallery) || item.gallery.length === 0) {
      item.gallery = [processed.relativePath];
    } else {
      item.gallery[0] = processed.relativePath;
    }
    item.accentColor = processed.accentColor;
    applyDynamicAccent(processed.accentColor);
    markDirty(true);
    renderEditorAll();
    ed.onToast(
      `Image WebP appliquée à « ${item.title} » + accent ${processed.accentColor} extrait !`,
      'success'
    );
  } catch (err) {
    ed.onToast(err.message, 'error');
  }
}

/* ==========================================================================
   SIDEBAR MODE ÉDITEUR (DRAG & DROP CATÉGORIES / SOUS-CATÉGORIES / RECLASSEMENT)
   ========================================================================== */

function renderEditorSidebar() {
  const data = ed.getData();
  if (!data) return;

  const brandName = document.getElementById('brand-name');
  const brandSlogan = document.getElementById('brand-slogan');
  if (brandName) brandName.textContent = data.site.name;
  if (brandSlogan) brandSlogan.textContent = data.site.slogan;

  document.getElementById('admin-nav-home')?.classList.toggle('is-active', ed.view === 'home');
  document.getElementById('admin-nav-drafts')?.classList.toggle('is-active', ed.view === 'drafts');
  document.getElementById('admin-nav-lab')?.classList.toggle('is-active', ed.view === 'lab');

  const draftsCount = data.items.filter((i) => i.status === 'draft').length;
  const draftsEl = document.getElementById('admin-drafts-count');
  if (draftsEl) draftsEl.textContent = String(draftsCount);

  const catsContainer = document.getElementById('admin-sidebar-categories');
  catsContainer.innerHTML = data.categories
    .map((cat, catIdx) => {
      const count = data.items.filter((i) => i.categoryId === cat.id).length;
      const hasSubs = Array.isArray(cat.subcategories) && cat.subcategories.length > 0;
      const isOpen = ed.openCategories.has(cat.id);
      const isActive =
        ed.view === 'category' &&
        ed.activeCategoryId === cat.id &&
        !ed.activeSubcategoryId;

      const subsHtml = hasSubs
        ? `<div class="nav-sublist">
            ${cat.subcategories
              .map((sub, subIdx) => {
                const subCount = data.items.filter(
                  (i) => i.categoryId === cat.id && i.subcategoryId === sub.id
                ).length;
                const subActive =
                  ed.view === 'category' &&
                  ed.activeCategoryId === cat.id &&
                  ed.activeSubcategoryId === sub.id;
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

      return `<div class="nav-cat-block ${isOpen ? 'is-open' : ''}" data-drop-cat="${escapeHtml(cat.id)}">
        <div class="nav-cat-row" draggable="true" data-drag-cat-idx="${catIdx}">
          <button class="nav-item ${isActive ? 'is-active' : ''}" type="button" data-cat-select="${escapeHtml(cat.id)}">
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

  const moodsEl = document.getElementById('admin-sidebar-moods');
  moodsEl.innerHTML = data.moods
    .map((m) => {
      const isActive = ed.view === 'mood' && ed.activeMoodId === m.id;
      return `<button class="mood-pill ${isActive ? 'is-active' : ''}" type="button" data-mood-id="${escapeHtml(m.id)}" title="Clic : filtrer · Double-clic : renommer">
        ${renderIcon(m.icon, 13)}
        <span>${escapeHtml(m.label)}</span>
      </button>`;
    })
    .join('');

  catsContainer.querySelectorAll('[data-cat-select]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const catId = btn.dataset.catSelect;
      ed.openCategories.add(catId);
      ed.view = 'category';
      ed.activeCategoryId = catId;
      ed.activeSubcategoryId = null;
      renderEditorAll();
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
      if (ed.openCategories.has(id)) ed.openCategories.delete(id);
      else ed.openCategories.add(id);
      renderEditorSidebar();
    });
  });

  catsContainer.querySelectorAll('[data-sub-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      ed.view = 'category';
      ed.activeCategoryId = btn.dataset.catId;
      ed.activeSubcategoryId = btn.dataset.subId;
      renderEditorAll();
    });

    btn.addEventListener('dragstart', (e) => {
      e.stopPropagation();
      ed.dragPayload = {
        kind: 'subcat',
        catId: btn.dataset.catId,
        fromIdx: Number(btn.dataset.subIdx)
      };
      btn.classList.add('is-dragging');
    });
    btn.addEventListener('dragend', () => {
      btn.classList.remove('is-dragging');
      ed.dragPayload = null;
    });
    btn.addEventListener('dragover', (e) => {
      if (
        ed.dragPayload?.kind === 'item' ||
        (ed.dragPayload?.kind === 'subcat' && ed.dragPayload.catId === btn.dataset.catId)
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
      if (ed.dragPayload?.kind === 'item') {
        reclassifyItem(ed.dragPayload.itemId, btn.dataset.catId, btn.dataset.subId);
      } else if (
        ed.dragPayload?.kind === 'subcat' &&
        ed.dragPayload.catId === btn.dataset.catId
      ) {
        const cat = getCategoryById(data, btn.dataset.catId);
        moveArrayItem(cat.subcategories, ed.dragPayload.fromIdx, Number(btn.dataset.subIdx));
        markDirty(true);
        renderEditorSidebar();
      }
    });
  });

  catsContainer.querySelectorAll('[data-drag-cat-idx]').forEach((row) => {
    const catIdx = Number(row.dataset.dragCatIdx);
    const catId = row.closest('[data-drop-cat]').dataset.dropCat;

    row.addEventListener('dragstart', () => {
      ed.dragPayload = { kind: 'category', fromIdx: catIdx };
      row.classList.add('is-dragging');
    });
    row.addEventListener('dragend', () => {
      row.classList.remove('is-dragging');
      ed.dragPayload = null;
    });
    row.addEventListener('dragover', (e) => {
      if (ed.dragPayload?.kind === 'category' || ed.dragPayload?.kind === 'item') {
        e.preventDefault();
        row.classList.add('is-drop-target');
      }
    });
    row.addEventListener('dragleave', () => row.classList.remove('is-drop-target'));
    row.addEventListener('drop', (e) => {
      e.preventDefault();
      row.classList.remove('is-drop-target');
      if (ed.dragPayload?.kind === 'category') {
        moveArrayItem(data.categories, ed.dragPayload.fromIdx, catIdx);
        markDirty(true);
        renderEditorAll();
      } else if (ed.dragPayload?.kind === 'item') {
        reclassifyItem(ed.dragPayload.itemId, catId, null);
      }
    });
  });

  moodsEl.querySelectorAll('[data-mood-id]').forEach((pill) => {
    pill.addEventListener('click', () => {
      ed.view = 'mood';
      ed.activeMoodId = pill.dataset.moodId;
      renderEditorAll();
    });
    pill.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      const mood = data.moods.find((m) => m.id === pill.dataset.moodId);
      if (!mood) return;
      const next = prompt('Renommer cette humeur (laisser vide pour supprimer) :', mood.label);
      if (next === null) return;
      if (!next.trim()) data.moods = data.moods.filter((m) => m.id !== mood.id);
      else mood.label = next.trim();
      markDirty(true);
      renderEditorAll();
    });
  });
}

function reclassifyItem(itemId, targetCatId, targetSubId = null) {
  const data = ed.getData();
  const item = data.items.find((i) => i.id === itemId);
  const cat = getCategoryById(data, targetCatId);
  if (!item || !cat) return;
  item.categoryId = cat.id;
  item.subcategoryId = targetSubId ?? (cat.subcategories?.[0]?.id || '');
  ed.openCategories.add(cat.id);
  markDirty(true);
  renderEditorAll();
  const sub = getSubcategoryById(cat, item.subcategoryId);
  ed.onToast(`« ${item.title} » déplacé dans ${cat.name}${sub ? ` / ${sub.name}` : ''}.`, 'success');
}

/* ==========================================================================
   ZONE CENTRALE EN MODE ÉDITEUR (HERO + RANGÉES EN SLIDE + VUES)
   ========================================================================== */

function renderEditorCardHtml(item, category) {
  const format = category?.cardFormat || '16:9';
  const ratioClass =
    format === '1:1' ? 'card--1-1' : format === '3:4' ? 'card--3-4' : 'card--16-9';
  const sub = getSubcategoryById(category, item.subcategoryId);
  const isSelected = ed.drawerType === 'item' && ed.selectedItemId === item.id;
  const isDraft = item.status === 'draft';

  return `<button
    class="card ${ratioClass} ${isSelected ? 'is-selected' : ''}"
    type="button"
    draggable="true"
    data-admin-card="${escapeHtml(item.id)}"
  >
    <div class="card-media">
      <img src="${escapeHtml(resolveEditorImage(item.image))}" alt="${escapeHtml(item.title)}" loading="lazy" />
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
  const data = ed.getData();
  container.querySelectorAll('[data-admin-card]').forEach((card) => {
    const itemId = card.dataset.adminCard;

    card.addEventListener('click', () => openItemDrawer(itemId, false));

    card.addEventListener('dragstart', (e) => {
      ed.dragPayload = { kind: 'item', itemId };
      e.dataTransfer.effectAllowed = 'move';
      card.classList.add('is-dragging');
    });
    card.addEventListener('dragend', () => {
      card.classList.remove('is-dragging');
      ed.dragPayload = null;
    });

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
        const item = data.items.find((i) => i.id === itemId);
        applyImageFileToItem(item, file);
      }
    });
  });
}

function renderEditorHome(container) {
  const data = ed.getData();
  const itemMap = new Map(data.items.map((i) => [i.id, i]));
  const featured = data.featuredIds.map((id) => itemMap.get(id)).filter(Boolean);
  const heroList = featured.length > 0 ? featured : data.items.slice(0, 1);
  if (ed.heroIndex >= heroList.length) ed.heroIndex = 0;
  const currentHero = heroList[ed.heroIndex];

  if (currentHero && !ed.selectedItemId) {
    applyDynamicAccent(currentHero.accentColor || data.site.defaultAccent);
  }

  const heroHtml = currentHero
    ? `<section class="hero" id="admin-hero-banner">
        <div class="hero-bg">
          <img src="${escapeHtml(resolveEditorImage(currentHero.image))}" alt="${escapeHtml(currentHero.title)}" />
        </div>
        <div class="hero-content">
          <div class="hero-eyebrow">
            ${renderIcon('sparkles', 14)}
            <span>Mode Éditeur · Glissez une carte ici pour l'ajouter au Hero</span>
          </div>
          <h1 class="hero-title">${escapeHtml(currentHero.title)}</h1>
          <p class="hero-tagline">${escapeHtml(currentHero.tagline)}</p>
          <div class="hero-actions">
            <button class="btn btn--primary" type="button" data-hero-edit="${escapeHtml(currentHero.id)}">
              <span>Éditer à droite</span>
            </button>
          </div>
        </div>
        <div class="hero-controls">
          <div class="admin-hero-pills">
            ${data.featuredIds
              .map((fid, idx) => {
                const fItem = itemMap.get(fid);
                if (!fItem) return '';
                return `<div class="admin-hero-pill ${idx === ed.heroIndex ? 'is-active' : ''}" draggable="true" data-hero-idx="${idx}">
                  <span data-hero-select="${idx}">${idx + 1}. ${escapeHtml(fItem.title)}</span>
                  <button class="admin-hero-pill-remove" type="button" data-hero-remove="${idx}" title="Retirer du Hero">×</button>
                </div>`;
              })
              .join('')}
          </div>
        </div>
      </section>`
    : '';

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
              ? catItems.map((item) => renderEditorCardHtml(item, cat)).join('')
              : `<div class="empty-state" style="width:100%; padding:24px;">Aucune pépite publiée dans ${escapeHtml(cat.name)}. Glissez une carte ici ou cliquez sur « + Ajouter ici ».</div>`
          }
        </div>
      </section>`;
    })
    .join('');

  container.innerHTML = `${heroHtml}<div class="rows-container">${rowsHtml}</div>`;

  const heroEl = container.querySelector('#admin-hero-banner');
  if (heroEl) {
    heroEl.querySelector('[data-hero-edit]')?.addEventListener('click', (e) => {
      openItemDrawer(e.currentTarget.dataset.heroEdit, false);
    });

    heroEl.addEventListener('dragover', (e) => {
      if (ed.dragPayload?.kind === 'item') {
        e.preventDefault();
        heroEl.classList.add('is-drop-target');
      }
    });
    heroEl.addEventListener('dragleave', () => heroEl.classList.remove('is-drop-target'));
    heroEl.addEventListener('drop', (e) => {
      e.preventDefault();
      heroEl.classList.remove('is-drop-target');
      if (ed.dragPayload?.kind === 'item') {
        const id = ed.dragPayload.itemId;
        if (!data.featuredIds.includes(id)) {
          data.featuredIds.push(id);
          ed.heroIndex = data.featuredIds.length - 1;
          markDirty(true);
          renderEditorAll();
          ed.onToast('Pépite ajoutée à la bannière Hero !', 'success');
        }
      }
    });

    heroEl.querySelectorAll('[data-hero-select]').forEach((el) => {
      el.addEventListener('click', () => {
        ed.heroIndex = Number(el.dataset.heroSelect);
        renderEditorHome(container);
      });
    });

    heroEl.querySelectorAll('[data-hero-remove]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        data.featuredIds.splice(Number(btn.dataset.heroRemove), 1);
        ed.heroIndex = 0;
        markDirty(true);
        renderEditorHome(container);
      });
    });

    heroEl.querySelectorAll('[data-hero-idx]').forEach((pill) => {
      const idx = Number(pill.dataset.heroIdx);
      pill.addEventListener('dragstart', (e) => {
        e.stopPropagation();
        ed.dragPayload = { kind: 'hero', fromIdx: idx };
      });
      pill.addEventListener('dragend', () => (ed.dragPayload = null));
      pill.addEventListener('dragover', (e) => {
        if (ed.dragPayload?.kind === 'hero') e.preventDefault();
      });
      pill.addEventListener('drop', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (ed.dragPayload?.kind === 'hero') {
          moveArrayItem(data.featuredIds, ed.dragPayload.fromIdx, idx);
          ed.heroIndex = idx;
          markDirty(true);
          renderEditorHome(container);
        }
      });
    });
  }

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
      if (ed.dragPayload?.kind === 'item') {
        e.preventDefault();
        sec.classList.add('is-drop-target');
      }
    });
    sec.addEventListener('dragleave', () => sec.classList.remove('is-drop-target'));
    sec.addEventListener('drop', (e) => {
      if (ed.dragPayload?.kind === 'item') {
        e.preventDefault();
        sec.classList.remove('is-drop-target');
        reclassifyItem(ed.dragPayload.itemId, catId, null);
      }
    });
  });

  bindCardEvents(container);
}

function renderEditorFilteredGrid(container) {
  const data = ed.getData();
  let title = '';
  let kicker = '';
  let desc = '';
  let items = [];
  let cardFormat = '16:9';

  if (ed.view === 'drafts') {
    kicker = 'Préparation';
    title = 'Brouillons';
    desc = 'Ces pépites restent invisibles en Mode Visiteur tant que leur statut est « Brouillon ».';
    items = data.items.filter((i) => i.status === 'draft');
  } else if (ed.view === 'mood') {
    const mood = data.moods.find((m) => m.id === ed.activeMoodId);
    kicker = 'Humeur · Double-cliquez sur la pastille dans la sidebar pour la renommer';
    title = mood?.label || 'Humeur';
    items = data.items.filter((i) => (i.moods || []).includes(ed.activeMoodId));
  } else if (ed.view === 'category') {
    const cat = getCategoryById(data, ed.activeCategoryId);
    const sub = getSubcategoryById(cat, ed.activeSubcategoryId);
    kicker = `${cat?.name || 'Catégorie'} · Format ${cat?.cardFormat || '16:9'}`;
    title = sub ? sub.name : cat?.name || '';
    desc = cat?.description || '';
    cardFormat = cat?.cardFormat || '16:9';
    items = sortItemsForUser(
      data.items.filter(
        (i) =>
          i.categoryId === ed.activeCategoryId &&
          (!ed.activeSubcategoryId || i.subcategoryId === ed.activeSubcategoryId)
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
          ed.view === 'category'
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
                return renderEditorCardHtml(item, { ...cat, cardFormat });
              })
              .join('')}
          </div>`
        : `<div class="empty-state">Aucune fiche dans cette vue pour le moment.</div>`
    }
  </section>`;

  container.querySelector('#grid-add-item')?.addEventListener('click', () => {
    createNewItem(ed.activeCategoryId, ed.activeSubcategoryId);
  });
  container.querySelector('#grid-edit-cat')?.addEventListener('click', () => {
    openCategoryDrawer(ed.activeCategoryId);
  });

  bindCardEvents(container);
}

/* ==========================================================================
   MODÉRATION DU LABO
   ========================================================================== */

async function renderEditorLabModeration(container) {
  const data = ed.getData();
  container.innerHTML = `<section class="catalog-view">
    <header class="catalog-header">
      <div class="catalog-kicker">Modération administrateur</div>
      <h1 class="catalog-title">Le Labo (Propositions d'amis)</h1>
      <p class="catalog-desc">Promouvez les meilleures propositions dans la sélection officielle (avec mention « Déniché par [Pseudo] ») ou retirez-les du Labo.</p>
    </header>
    <div id="admin-lab-area"><div class="empty-state">Chargement des propositions...</div></div>
  </section>`;

  const area = container.querySelector('#admin-lab-area');
  try {
    ed.labSuggestions = await fetchLabSuggestions(true);
    const labCountEl = document.getElementById('admin-lab-count');
    if (labCountEl) labCountEl.textContent = String(ed.labSuggestions.length);

    if (ed.labSuggestions.length === 0) {
      area.innerHTML = `<div class="empty-state">Aucune proposition en attente dans Le Labo.</div>`;
      return;
    }

    const sorted = [...ed.labSuggestions].sort(
      (a, b) => (b.upCount || 0) - (b.mehCount || 0) - ((a.upCount || 0) - (a.mehCount || 0))
    );

    area.innerHTML = `<div class="lab-grid">
      ${sorted
        .map((sug) => {
          const cat = getCategoryById(data, sug.categoryId);
          return `<article class="lab-card">
            <div>
              <div class="catalog-kicker" style="margin-bottom:6px;">
                ${escapeHtml(cat?.name || 'Sans catégorie')} · Proposé par <strong>${escapeHtml(sug.authorName || 'Ami')}</strong>
              </div>
              <h3 style="margin:0 0 6px; font-family:var(--font-display); font-size:26px; font-weight:400;">${escapeHtml(sug.title)}</h3>
              <p style="margin:0 0 10px; font-size:13.5px; color:var(--text-secondary);">${escapeHtml(sug.tagline || '')}</p>
              <div style="font-size:12px; color:var(--text-muted); margin-bottom:10px;">
                Votes : <strong style="color:var(--success);">👍 ${sug.upCount || 0} Pour</strong> · <strong style="color:var(--danger);">👎 ${sug.mehCount || 0} Bof</strong>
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
        if (!confirm('Supprimer définitivement cette proposition du Labo ?')) return;
        try {
          await deleteLabSuggestion(btn.dataset.rejectSug);
          ed.onToast('Proposition retirée du Labo.', 'info');
          renderEditorLabModeration(container);
        } catch (err) {
          ed.onToast(err.message, 'error');
        }
      });
    });
  } catch (err) {
    area.innerHTML = `<div class="empty-state">${escapeHtml(err.message)}</div>`;
  }
}

async function promoteSuggestion(suggestionId) {
  const data = ed.getData();
  const sug = ed.labSuggestions.find((s) => s.id === suggestionId);
  if (!sug) return;

  const baseSlug = slugify(sug.title);
  const exists = data.items.some((i) => i.id === baseSlug || i.slug === baseSlug);
  const finalSlug = exists ? `${baseSlug}-${Date.now().toString(36).slice(-3)}` : baseSlug;
  const cat = getCategoryById(data, sug.categoryId) || data.categories[0];

  const promotedItem = {
    id: finalSlug,
    slug: finalSlug,
    title: sug.title,
    tagline: sug.tagline || '',
    description: sug.description || sug.tagline || '',
    editorialNote: '',
    discoveredBy: sug.authorName || 'Ami',
    discoveredByUid: sug.authorUid || '',
    url: sug.url,
    embedUrl: '',
    categoryId: cat?.id || '',
    subcategoryId: sug.subcategoryId || cat?.subcategories?.[0]?.id || '',
    tags: Array.isArray(sug.tags) ? sug.tags : [],
    moods: Array.isArray(sug.moods) ? sug.moods : [],
    accentColor: data.site.defaultAccent || '#E07A5F',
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

  data.items.unshift(promotedItem);
  markDirty(true);

  try {
    await deleteLabSuggestion(suggestionId);
  } catch {
    // Non bloquant
  }

  ed.view = 'home';
  openItemDrawer(promotedItem.id, false);
  renderEditorAll();
  ed.onToast(
    `« ${promotedItem.title} » promu avec « Déniché par ${promotedItem.discoveredBy} » ! Sauvegardez avec Ctrl+S.`,
    'success'
  );
}

/* ==========================================================================
   PANNEAU DROIT EN SPLIT-VIEW (FICHE DOUBLE-CLIC + FORMULAIRE COMPLET + CATÉGORIE)
   ========================================================================== */

function createNewItem(catId = null, subId = null) {
  const data = ed.getData();
  const cat = (catId && getCategoryById(data, catId)) || data.categories[0];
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
    accentColor: data.site.defaultAccent || '#E07A5F',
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

  data.items.unshift(newItem);
  markDirty(true);
  openItemDrawer(newItem.id, true);
  renderEditorAll();
}

function openItemDrawer(itemId, editMode = false) {
  ed.drawerType = 'item';
  ed.selectedItemId = itemId;
  ed.drawerEditMode = editMode;
  document.getElementById('app-shell').classList.add('detail-open');
  renderRightDrawer();

  document.querySelectorAll('[data-admin-card]').forEach((c) => {
    c.classList.toggle('is-selected', c.dataset.adminCard === itemId);
  });
}

function openCategoryDrawer(catId) {
  ed.drawerType = 'category';
  ed.editingCategoryId = catId;
  ed.selectedItemId = null;
  document.getElementById('app-shell').classList.add('detail-open');
  renderRightDrawer();
}

export function closeEditorDrawer() {
  ed.drawerType = null;
  ed.selectedItemId = null;
  ed.editingCategoryId = null;
  document.getElementById('app-shell')?.classList.remove('detail-open');
  const box = document.getElementById('detail-drawer-content');
  if (box) box.innerHTML = '';
  document.querySelectorAll('.card.is-selected').forEach((c) => c.classList.remove('is-selected'));
}

function renderRightDrawer() {
  const box = document.getElementById('detail-drawer-content');
  const data = ed.getData();
  if (!ed.drawerType || !data) {
    if (box) box.innerHTML = '';
    return;
  }
  if (ed.drawerType === 'category') {
    renderCategoryDrawerContent(box, data);
    return;
  }

  const item = data.items.find((i) => i.id === ed.selectedItemId);
  if (!item) {
    closeEditorDrawer();
    return;
  }

  applyDynamicAccent(item.accentColor || data.site.defaultAccent);

  if (ed.drawerEditMode) renderItemFullForm(box, data, item);
  else renderItemNaturalSheet(box, data, item);
}

function renderItemNaturalSheet(box, data, item) {
  const cat = getCategoryById(data, item.categoryId);
  const sub = getSubcategoryById(cat, item.subcategoryId);
  const embedUrl = getEmbedUrl(item);
  const gallery = Array.isArray(item.gallery) && item.gallery.length > 0 ? item.gallery : [item.image];
  const similar = getSimilarItems(data, item, 4);
  const isDraft = item.status === 'draft';
  const isInHero = data.featuredIds.includes(item.id);

  box.innerHTML = `
    <div class="admin-drawer-toolbar">
      <div class="admin-drawer-toolbar-left">
        <button id="drawer-toggle-edit" class="btn btn--primary btn--sm" type="button">
          ${renderIcon('edit', 13)}
          <span>Modifier</span>
        </button>
        <button id="drawer-toggle-status" class="btn btn--secondary btn--sm" type="button">
          ${isDraft ? 'Publier' : 'Brouillon'}
        </button>
        <button id="drawer-toggle-hero" class="btn btn--secondary btn--sm" type="button">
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
      <img src="${escapeHtml(resolveEditorImage(gallery[0]))}" alt="${escapeHtml(item.title)}" />
      <div class="detail-hero-gradient"></div>
      <input id="drawer-quick-file" type="file" accept="image/*" hidden />
    </div>

    <div class="detail-body">
      <div class="admin-hint-banner">
        <strong>Double-cliquez</strong> sur un texte ci-dessous pour le modifier sur place, glissez une image sur la couverture, ou cliquez sur <strong>Modifier</strong>.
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
        ${embedUrl ? `<span class="badge">Aperçu intégré actif</span>` : ''}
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
              <h3 class="detail-similar-title">Pépites similaires</h3>
              <div class="similar-grid">
                ${similar
                  .map((sim) => {
                    const simCat = getCategoryById(data, sim.categoryId);
                    return `<button class="similar-card" type="button" data-jump-item="${escapeHtml(sim.id)}">
                      <img src="${escapeHtml(resolveEditorImage(sim.image))}" alt="" />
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

  makeDoubleClickEditable(box.querySelector('#inline-title'), (v) => {
    item.title = v || 'Sans titre';
    if (item.slug.startsWith('pepite-')) item.slug = slugify(item.title);
    markDirty(true);
    renderEditorAll();
  });

  makeDoubleClickEditable(box.querySelector('#inline-tagline'), (v) => {
    item.tagline = v;
    markDirty(true);
    renderEditorAll();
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
    renderEditorAll();
  });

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

  box.querySelector('#drawer-toggle-edit').addEventListener('click', () => {
    ed.drawerEditMode = true;
    renderRightDrawer();
  });

  box.querySelector('#drawer-toggle-status').addEventListener('click', () => {
    item.status = isDraft ? 'published' : 'draft';
    markDirty(true);
    renderEditorAll();
  });

  box.querySelector('#drawer-toggle-hero').addEventListener('click', () => {
    if (isInHero) data.featuredIds = data.featuredIds.filter((id) => id !== item.id);
    else data.featuredIds.push(item.id);
    markDirty(true);
    renderEditorAll();
  });

  box.querySelector('#drawer-dup-btn').addEventListener('click', () => {
    const clone = structuredClone(item);
    const sfx = Date.now().toString(36).slice(-4);
    clone.id = `${item.id}-${sfx}`;
    clone.slug = `${item.slug}-${sfx}`;
    clone.title = `${item.title} (copie)`;
    clone.status = 'draft';
    data.items.unshift(clone);
    markDirty(true);
    openItemDrawer(clone.id, false);
    renderEditorAll();
    ed.onToast('Pépite dupliquée en brouillon.', 'info');
  });

  box.querySelector('#drawer-del-btn').addEventListener('click', () => {
    if (!confirm(`Supprimer définitivement « ${item.title} » ?`)) return;
    data.items = data.items.filter((i) => i.id !== item.id);
    data.featuredIds = data.featuredIds.filter((id) => id !== item.id);
    markDirty(true);
    closeEditorDrawer();
    renderEditorAll();
    ed.onToast('Pépite supprimée.', 'info');
  });

  box.querySelector('#drawer-close-btn').addEventListener('click', closeEditorDrawer);

  box.querySelectorAll('[data-jump-item]').forEach((btn) => {
    btn.addEventListener('click', () => openItemDrawer(btn.dataset.jumpItem, false));
  });
}

function renderItemFullForm(box, data, item) {
  const selectedCat = getCategoryById(data, item.categoryId);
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
            ${data.categories.map((c) => `<option value="${escapeHtml(c.id)}" ${c.id === item.categoryId ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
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
          ${data.moods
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
          <label for="f-pricing">Tarif</label>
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
                <img src="${escapeHtml(resolveEditorImage(src))}" alt="" />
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
      if (refreshCenter) renderEditorCenter();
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
    const cat = getCategoryById(data, item.categoryId);
    item.subcategoryId = cat?.subcategories?.[0]?.id || '';
    markDirty(true);
    renderEditorAll();
  });

  box.querySelector('#f-subcat').addEventListener('change', (e) => {
    item.subcategoryId = e.target.value;
    markDirty(true);
    renderEditorCenter();
  });

  box.querySelector('#f-rating').addEventListener('change', (e) => {
    item.rating = e.target.value;
    markDirty(true);
    renderEditorCenter();
  });

  box.querySelector('#f-status').addEventListener('change', (e) => {
    item.status = e.target.value;
    markDirty(true);
    renderEditorSidebar();
    renderEditorCenter();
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
      ed.pendingImages.set(p.relativePath, p.blob);
      ed.previewObjectUrls.set(p.relativePath, p.previewUrl);
      ed.cloudFallbackDataUrls.set(p.relativePath, p.compactDataUrl);
      item.gallery = [...(item.gallery || []), p.relativePath];
      markDirty(true);
      renderRightDrawer();
    } catch (err) {
      ed.onToast(err.message, 'error');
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
    ed.drawerEditMode = false;
    renderRightDrawer();
  });

  box.querySelector('#form-close-btn').addEventListener('click', closeEditorDrawer);
}

function renderCategoryDrawerContent(box, data) {
  const cat = getCategoryById(data, ed.editingCategoryId);
  if (!cat) {
    closeEditorDrawer();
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
        <label>Sous-catégories (réordonnables par Drag &amp; Drop dans la sidebar)</label>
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
    renderEditorSidebar();
    renderEditorCenter();
  });

  box.querySelector('#c-format').addEventListener('change', (e) => {
    cat.cardFormat = e.target.value;
    markDirty(true);
    renderEditorCenter();
  });

  box.querySelector('#c-icon').addEventListener('change', (e) => {
    cat.icon = e.target.value;
    markDirty(true);
    renderEditorSidebar();
  });

  box.querySelector('#c-desc').addEventListener('input', (e) => {
    cat.description = e.target.value;
    markDirty(true);
    renderEditorCenter();
  });

  box.querySelectorAll('[data-sub-inp]').forEach((inp) => {
    inp.addEventListener('input', (e) => {
      cat.subcategories[Number(inp.dataset.subInp)].name = e.target.value;
      markDirty(true);
      renderEditorSidebar();
      renderEditorCenter();
    });
  });

  box.querySelectorAll('[data-sub-del]').forEach((btn) => {
    btn.addEventListener('click', () => {
      cat.subcategories.splice(Number(btn.dataset.subDel), 1);
      markDirty(true);
      renderEditorAll();
    });
  });

  box.querySelector('#c-add-sub').addEventListener('click', () => {
    cat.subcategories = cat.subcategories || [];
    cat.subcategories.push({
      id: `sub-${Date.now().toString(36).slice(-4)}`,
      name: 'Nouvelle sous-catégorie'
    });
    ed.openCategories.add(cat.id);
    markDirty(true);
    renderEditorAll();
  });

  box.querySelector('#cat-del-btn').addEventListener('click', () => {
    if (!confirm(`Supprimer la catégorie « ${cat.name} » ?`)) return;
    data.categories = data.categories.filter((c) => c.id !== cat.id);
    markDirty(true);
    closeEditorDrawer();
    renderEditorAll();
  });

  box.querySelector('#cat-close-btn').addEventListener('click', closeEditorDrawer);
}

/* ==========================================================================
   CYCLE DE VIE DU MODE ÉDITEUR (INIT / ENTER / EXIT)
   ========================================================================== */

function renderEditorCenter() {
  const mainEl = document.getElementById('main-content');
  if (ed.view === 'home') renderEditorHome(mainEl);
  else if (ed.view === 'lab') renderEditorLabModeration(mainEl);
  else renderEditorFilteredGrid(mainEl);
}

export function renderEditorAll() {
  if (!ed.active) return;
  renderEditorSidebar();
  renderEditorCenter();
  if (ed.drawerType) renderRightDrawer();
}

export async function initEditorModule({ getData, setData, onToast, onOpenMembersFromEditor }) {
  ed.getData = getData;
  ed.setData = setData;
  ed.onToast = onToast;
  ed.onOpenMembersFromEditor = onOpenMembersFromEditor;

  if (ed.initializedDom) return;
  ed.initializedDom = true;

  const brandName = document.getElementById('brand-name');
  const brandSlogan = document.getElementById('brand-slogan');
  makeDoubleClickEditable(brandName, (v) => {
    if (v) ed.getData().site.name = v;
    markDirty(true);
  });
  makeDoubleClickEditable(brandSlogan, (v) => {
    ed.getData().site.slogan = v;
    markDirty(true);
  });

  document.getElementById('admin-new-item-btn')?.addEventListener('click', () => {
    createNewItem(ed.view === 'category' ? ed.activeCategoryId : null, ed.activeSubcategoryId);
  });

  document.getElementById('admin-nav-home')?.addEventListener('click', () => {
    ed.view = 'home';
    ed.activeCategoryId = null;
    ed.activeSubcategoryId = null;
    renderEditorAll();
  });

  document.getElementById('admin-nav-drafts')?.addEventListener('click', () => {
    ed.view = 'drafts';
    renderEditorAll();
  });

  document.getElementById('admin-nav-lab')?.addEventListener('click', () => {
    ed.view = 'lab';
    renderEditorAll();
  });

  document.getElementById('admin-nav-members')?.addEventListener('click', () => {
    ed.onOpenMembersFromEditor?.();
  });

  document.getElementById('admin-add-cat-btn')?.addEventListener('click', () => {
    const data = ed.getData();
    const id = `cat-${Date.now().toString(36).slice(-4)}`;
    data.categories.push({
      id,
      name: 'Nouvelle catégorie',
      icon: 'sparkles',
      description: '',
      cardFormat: '16:9',
      subcategories: []
    });
    markDirty(true);
    openCategoryDrawer(id);
    renderEditorAll();
  });

  document.getElementById('admin-add-mood-btn')?.addEventListener('click', () => {
    const label = prompt('Nom de la nouvelle humeur :');
    if (!label || !label.trim()) return;
    ed.getData().moods.push({
      id: slugify(label),
      label: label.trim(),
      icon: 'sparkles'
    });
    markDirty(true);
    renderEditorSidebar();
  });

  document.getElementById('admin-save-btn')?.addEventListener('click', handleEditorSave);
  document.getElementById('floating-save-btn')?.addEventListener('click', handleEditorSave);

  document.getElementById('fs-pick-btn')?.addEventListener('click', async () => {
    if (!isFileSystemAccessSupported()) {
      downloadFallbackFiles(ed.getData(), ed.pendingImages);
      ed.onToast('Fichiers locaux content.json, content.js et images exportés !', 'info');
      return;
    }
    try {
      const handle = await pickProjectDirectory();
      await connectDirectoryHandle(handle);
    } catch (err) {
      if (err?.name !== 'AbortError') ed.onToast(err.message, 'error');
    }
  });

  document.getElementById('fs-reconnect-btn')?.addEventListener('click', async () => {
    if (ed.storedHandle) await connectDirectoryHandle(ed.storedHandle);
  });

  document.addEventListener('keydown', (e) => {
    if (!ed.active) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      handleEditorSave();
    } else if (e.key === 'Escape' && ed.drawerType) {
      closeEditorDrawer();
    }
  });

  window.addEventListener('beforeunload', (e) => {
    if (ed.isDirty) {
      e.preventDefault();
      e.returnValue = '';
    }
  });

  ed.storedHandle = await getStoredDirectoryHandle();
  updateFsStatusUi();
}

export function enterEditorMode() {
  if (!isAdminUser()) return;
  ed.active = true;
  document.getElementById('sidebar-normal-nav').hidden = true;
  document.getElementById('sidebar-editor-nav').hidden = false;
  document.getElementById('floating-save-btn').hidden = false;
  updateFsStatusUi();
  renderEditorAll();

  fetchLabSuggestions(false)
    .then((list) => {
      const el = document.getElementById('admin-lab-count');
      if (el) el.textContent = String(list.length);
    })
    .catch(() => {
      const el = document.getElementById('admin-lab-count');
      if (el) el.textContent = '0';
    });
}

export function exitEditorMode() {
  ed.active = false;
  closeEditorDrawer();
  document.getElementById('sidebar-editor-nav').hidden = true;
  document.getElementById('sidebar-normal-nav').hidden = false;
  document.getElementById('floating-save-btn').hidden = true;
}
