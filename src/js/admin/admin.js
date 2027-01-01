/**
 * Studio Administrateur Local — Les Inlogiques
 * Ergonomie 3 zones : Navigation | Liste filtrable & réorganisable | Éditeur & Aperçu live
 */

import '../../styles/main.css';
import '../../styles/components.css';
import '../../styles/admin.css';

import {
  applyDynamicAccent,
  escapeHtml,
  getCategoryById,
  loadContentData,
  normalizeData,
  resolveAssetUrl
} from '../content.js';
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

const adminState = {
  data: null,
  activeTab: 'items', // 'items' | 'categories' | 'featured' | 'settings'
  selectedItemId: null,
  selectedCategoryId: null,
  filterQuery: '',
  filterCategory: '',
  filterStatus: '',
  isDirty: false,
  dirHandle: null,
  storedHandle: null,
  pendingImages: new Map(), // relativePath -> Blob
  previewObjectUrls: new Map() // relativePath -> objectURL (pour prévisualisation immédiate avant sauvegarde)
};

function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  const el = document.createElement('div');
  el.className = `toast toast--${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => el.remove(), 3800);
}

function resolveAdminImage(src) {
  if (!src) return '';
  if (adminState.previewObjectUrls.has(src)) {
    return adminState.previewObjectUrls.get(src);
  }
  return resolveAssetUrl(src);
}

function markDirty(dirty = true) {
  adminState.isDirty = dirty;
  const pill = document.getElementById('dirty-indicator');
  if (pill) pill.hidden = !dirty;
}

function updateCounts() {
  if (!adminState.data) return;
  document.getElementById('count-items').textContent = adminState.data.items.length;
  document.getElementById('count-categories').textContent = adminState.data.categories.length;
  document.getElementById('count-featured').textContent = adminState.data.featuredIds.length;
}

function updateFsStatusUi() {
  const statusEl = document.getElementById('fs-status-text');
  const reconnectBtn = document.getElementById('fs-reconnect-btn');
  const pickBtn = document.getElementById('fs-pick-btn');

  if (!isFileSystemAccessSupported()) {
    const isFile = window.location.protocol === 'file:';
    statusEl.textContent = isFile
      ? 'Ouvert en fichier local (file://) : le bouton Sauvegarder télécharge content.json, content.js et vos nouvelles images.'
      : 'Mode secours (téléchargement JSON/JS/images) — navigateur sans File System Access API.';
    statusEl.classList.remove('is-connected');
    reconnectBtn.hidden = true;
    pickBtn.hidden = true;
    return;
  }

  if (adminState.dirHandle) {
    statusEl.textContent = `Connecté : ${adminState.dirHandle.name}`;
    statusEl.classList.add('is-connected');
    reconnectBtn.hidden = true;
    pickBtn.textContent = 'Changer de dossier';
  } else if (adminState.storedHandle) {
    statusEl.textContent = `Dernier dossier mémorisé : ${adminState.storedHandle.name}`;
    statusEl.classList.remove('is-connected');
    reconnectBtn.hidden = false;
    pickBtn.textContent = 'Choisir un autre dossier';
  } else {
    statusEl.textContent = 'Sélectionnez le dossier racine « Les Inlogiques » pour sauvegarder en 1 clic.';
    statusEl.classList.remove('is-connected');
    reconnectBtn.hidden = true;
    pickBtn.textContent = 'Ouvrir le dossier projet';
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
    adminState.dirHandle = handle;
    adminState.data = normalizeData(diskJson);
    adminState.selectedItemId = adminState.data.items[0]?.id || null;
    adminState.selectedCategoryId = adminState.data.categories[0]?.id || null;
    markDirty(false);
    updateFsStatusUi();
    renderAll();
    showToast(`Dossier « ${handle.name} » connecté et content.json chargé depuis le disque.`, 'success');
  } catch (err) {
    showToast(
      `Dossier invalide : vérifiez que vous avez bien sélectionné la racine du projet contenant public/data/content.json (${err.message}).`,
      'error'
    );
  }
}

async function handleSave() {
  if (!adminState.data) return;

  if (!isFileSystemAccessSupported()) {
    downloadFallbackFiles(adminState.data, adminState.pendingImages);
    showToast(
      'Mode secours : content.json (et les nouvelles images) ont été téléchargés. Placez-les dans public/data/ et public/assets/images/.',
      'info'
    );
    return;
  }

  if (!adminState.dirHandle) {
    try {
      const handle = await pickProjectDirectory();
      const granted = await verifyPermission(handle, true);
      if (!granted) {
        showToast("Sauvegarde annulée : permission d'écriture non accordée.", 'error');
        return;
      }
      adminState.dirHandle = handle;
      updateFsStatusUi();
    } catch (err) {
      if (err?.name !== 'AbortError') {
        showToast(`Impossible d'ouvrir le dossier : ${err.message}`, 'error');
      }
      return;
    }
  }

  try {
    const result = await saveProjectToDisk(
      adminState.dirHandle,
      adminState.data,
      adminState.pendingImages
    );
    if (!result?.ok) {
      throw new Error('La sauvegarde a échoué sans confirmation.');
    }
    const imgCount = result.writtenImages.length;
    adminState.pendingImages.clear();
    markDirty(false);
    showToast(
      `Sauvegardé sur disque ! content.json mis à jour${imgCount ? ` + ${imgCount} image(s) WebP écrite(s)` : ''}.`,
      'success'
    );
  } catch (err) {
    showToast(`Échec de la sauvegarde : ${err.message}`, 'error');
  }
}

function moveArrayItem(arr, fromIndex, toIndex) {
  if (fromIndex < 0 || toIndex < 0 || fromIndex >= arr.length || toIndex >= arr.length) return;
  const [moved] = arr.splice(fromIndex, 1);
  arr.splice(toIndex, 0, moved);
}

function bindDragReorder(container, selector, onReorder) {
  let dragIndex = null;
  container.querySelectorAll(selector).forEach((el) => {
    el.setAttribute('draggable', 'true');
    el.addEventListener('dragstart', () => {
      dragIndex = Number(el.dataset.index);
      el.classList.add('is-dragging');
    });
    el.addEventListener('dragend', () => {
      el.classList.remove('is-dragging');
      dragIndex = null;
    });
    el.addEventListener('dragover', (e) => e.preventDefault());
    el.addEventListener('drop', (e) => {
      e.preventDefault();
      const targetIndex = Number(el.dataset.index);
      if (dragIndex !== null && dragIndex !== targetIndex) {
        onReorder(dragIndex, targetIndex);
      }
    });
  });
}

function renderAll() {
  if (!adminState.data) return;
  updateCounts();

  const titles = {
    items: 'Contenus',
    categories: 'Catégories & Sous-catégories',
    featured: 'Pépites à la une (Hero)',
    settings: 'Paramètres & Slogan'
  };
  document.getElementById('admin-section-title').textContent = titles[adminState.activeTab];

  document.querySelectorAll('[data-admin-tab]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.adminTab === adminState.activeTab);
  });

  const grid = document.getElementById('admin-main-grid');
  const listPane = document.getElementById('admin-list-pane');
  const editorPane = document.getElementById('admin-editor-pane');

  if (adminState.activeTab === 'settings') {
    grid.classList.add('is-single-pane');
    listPane.hidden = true;
    renderSettingsEditor(editorPane);
  } else {
    grid.classList.remove('is-single-pane');
    listPane.hidden = false;
    if (adminState.activeTab === 'items') {
      renderItemsList(listPane);
      renderItemEditor(editorPane);
    } else if (adminState.activeTab === 'categories') {
      renderCategoriesList(listPane);
      renderCategoryEditor(editorPane);
    } else if (adminState.activeTab === 'featured') {
      renderFeaturedList(listPane);
      renderFeaturedPicker(editorPane);
    }
  }
}

/* ==========================================================================
   ONGLET 1 : CONTENUS
   ========================================================================== */
function renderItemsList(pane) {
  const { items, categories } = adminState.data;
  const filtered = items
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => {
      if (adminState.filterCategory && item.categoryId !== adminState.filterCategory) return false;
      if (adminState.filterStatus && (item.status || 'published') !== adminState.filterStatus) return false;
      if (adminState.filterQuery) {
        const q = adminState.filterQuery.toLowerCase();
        const hay = `${item.title} ${item.tagline} ${(item.tags || []).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

  pane.innerHTML = `
    <div class="admin-list-toolbar">
      <button id="btn-new-item" class="btn btn--primary btn--sm" type="button" style="width:100%;">
        + Nouvelle pépite
      </button>
      <input id="filter-items-q" type="search" placeholder="Filtrer par titre ou tag..." value="${escapeHtml(adminState.filterQuery)}" style="padding:8px 10px; border-radius:8px; background:var(--bg-app); border:1px solid var(--border-medium); font-size:13px;" />
      <div class="admin-list-toolbar-row">
        <select id="filter-items-cat" style="flex:1; padding:7px 8px; border-radius:8px; background:var(--bg-app); border:1px solid var(--border-medium); font-size:12.5px;">
          <option value="">Toutes catégories</option>
          ${categories.map((c) => `<option value="${escapeHtml(c.id)}" ${adminState.filterCategory === c.id ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
        </select>
        <select id="filter-items-status" style="width:118px; padding:7px 8px; border-radius:8px; background:var(--bg-app); border:1px solid var(--border-medium); font-size:12.5px;">
          <option value="">Tous statuts</option>
          <option value="published" ${adminState.filterStatus === 'published' ? 'selected' : ''}>Publié</option>
          <option value="draft" ${adminState.filterStatus === 'draft' ? 'selected' : ''}>Brouillon</option>
        </select>
      </div>
    </div>
    <div id="items-list-scroll" class="admin-list-scroll">
      ${filtered
        .map(({ item, index }) => {
          const cat = getCategoryById(adminState.data, item.categoryId);
          const isSelected = item.id === adminState.selectedItemId;
          const isDraft = item.status === 'draft';
          return `<div class="admin-list-card ${isSelected ? 'is-selected' : ''}" data-item-id="${escapeHtml(item.id)}" data-index="${index}">
            <img class="admin-list-thumb" src="${escapeHtml(resolveAdminImage(item.image))}" alt="" />
            <div class="admin-list-info">
              <div class="admin-list-title">${escapeHtml(item.title || 'Sans titre')}</div>
              <div class="admin-list-meta">
                <span>${escapeHtml(cat?.name || 'Sans catégorie')}</span>
                <span class="status-pill ${isDraft ? 'status-pill--draft' : 'status-pill--published'}">${isDraft ? 'Brouillon' : 'Publié'}</span>
              </div>
            </div>
            <div class="reorder-btns">
              <button class="reorder-btn" type="button" data-move-item="${index}" data-dir="-1" title="Monter">▲</button>
              <button class="reorder-btn" type="button" data-move-item="${index}" data-dir="1" title="Descendre">▼</button>
            </div>
          </div>`;
        })
        .join('')}
    </div>
  `;

  pane.querySelector('#btn-new-item').addEventListener('click', createNewItem);
  pane.querySelector('#filter-items-q').addEventListener('input', (e) => {
    adminState.filterQuery = e.target.value;
    renderItemsList(pane);
  });
  pane.querySelector('#filter-items-cat').addEventListener('change', (e) => {
    adminState.filterCategory = e.target.value;
    renderItemsList(pane);
  });
  pane.querySelector('#filter-items-status').addEventListener('change', (e) => {
    adminState.filterStatus = e.target.value;
    renderItemsList(pane);
  });

  pane.querySelectorAll('[data-item-id]').forEach((card) => {
    card.addEventListener('click', (e) => {
      if (e.target.closest('[data-move-item]')) return;
      adminState.selectedItemId = card.dataset.itemId;
      renderAll();
    });
  });

  pane.querySelectorAll('[data-move-item]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const idx = Number(btn.dataset.moveItem);
      const dir = Number(btn.dataset.dir);
      moveArrayItem(adminState.data.items, idx, idx + dir);
      markDirty(true);
      renderAll();
    });
  });

  bindDragReorder(pane.querySelector('#items-list-scroll'), '.admin-list-card', (from, to) => {
    moveArrayItem(adminState.data.items, from, to);
    markDirty(true);
    renderAll();
  });
}

function createNewItem() {
  const firstCat = adminState.data.categories[0];
  const uid = `pepite-${Date.now().toString(36)}`;
  const newItem = {
    id: uid,
    slug: uid,
    title: 'Nouvelle pépite',
    tagline: '',
    description: '',
    editorialNote: '',
    url: 'https://',
    embedUrl: '',
    categoryId: firstCat?.id || '',
    subcategoryId: firstCat?.subcategories?.[0]?.id || '',
    tags: [],
    moods: [],
    accentColor: adminState.data.site.defaultAccent || '#E07A5F',
    image: '',
    gallery: [],
    badges: {
      pricing: 'Gratuit',
      language: 'FR',
      accountRequired: false,
      mobileFriendly: true
    },
    rating: 'Pépite',
    status: 'draft',
    createdAt: new Date().toISOString().slice(0, 10)
  };
  adminState.data.items.unshift(newItem);
  adminState.selectedItemId = newItem.id;
  markDirty(true);
  renderAll();
}

function renderItemEditor(pane) {
  const item = adminState.data.items.find((i) => i.id === adminState.selectedItemId);
  if (!item) {
    pane.innerHTML = `<div class="empty-state">Sélectionnez une pépite dans la liste ou cliquez sur « + Nouvelle pépite ».</div>`;
    return;
  }

  applyDynamicAccent(item.accentColor || adminState.data.site.defaultAccent);

  const selectedCat = getCategoryById(adminState.data, item.categoryId);
  const subcats = selectedCat?.subcategories || [];
  const gallery = Array.isArray(item.gallery) ? item.gallery : [];

  pane.innerHTML = `
    <div class="editor-header-bar">
      <div>
        <div class="catalog-kicker">Édition de fiche</div>
        <h2 style="margin:0; font-family:var(--font-display); font-size:32px; font-weight:400;">${escapeHtml(item.title || 'Sans titre')}</h2>
      </div>
      <div class="editor-header-actions">
        <button id="btn-duplicate-item" class="btn btn--secondary btn--sm" type="button">Dupliquer</button>
        <button id="btn-delete-item" class="btn btn--danger btn--sm" type="button">Supprimer</button>
      </div>
    </div>

    <div class="editor-section">
      <div class="editor-section-title">Informations principales</div>
      <div class="editor-grid-2">
        <div class="field">
          <label for="f-title">Titre</label>
          <input id="f-title" type="text" value="${escapeHtml(item.title)}" />
        </div>
        <div class="field">
          <label for="f-slug">Slug (URL partageable #/item/...)</label>
          <input id="f-slug" type="text" value="${escapeHtml(item.slug)}" />
        </div>
      </div>

      <div class="field">
        <label for="f-tagline">Accroche courte (affichée sur les cartes &amp; le Hero)</label>
        <input id="f-tagline" type="text" value="${escapeHtml(item.tagline)}" />
      </div>

      <div class="field">
        <label for="f-desc">Description complète</label>
        <textarea id="f-desc" rows="3">${escapeHtml(item.description)}</textarea>
      </div>

      <div class="field">
        <label for="f-editorial">Encart « Pourquoi c'est inlogique » (ton perso / complice)</label>
        <textarea id="f-editorial" rows="2">${escapeHtml(item.editorialNote || '')}</textarea>
      </div>

      <div class="editor-grid-2">
        <div class="field">
          <label for="f-url">Lien externe (URL)</label>
          <input id="f-url" type="url" value="${escapeHtml(item.url)}" placeholder="https://..." />
        </div>
        <div class="field">
          <label for="f-embed">URL d'aperçu intégré (optionnel, ex. YouTube embed)</label>
          <input id="f-embed" type="url" value="${escapeHtml(item.embedUrl || '')}" placeholder="Détecté auto pour YouTube" />
        </div>
      </div>
    </div>

    <div class="editor-section">
      <div class="editor-section-title">Classement, Statut &amp; Découverte</div>
      <div class="editor-grid-3">
        <div class="field">
          <label for="f-cat">Catégorie</label>
          <select id="f-cat">
            ${adminState.data.categories.map((c) => `<option value="${escapeHtml(c.id)}" ${c.id === item.categoryId ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label for="f-subcat">Sous-catégorie</label>
          <select id="f-subcat">
            <option value="">Aucune</option>
            ${subcats.map((s) => `<option value="${escapeHtml(s.id)}" ${s.id === item.subcategoryId ? 'selected' : ''}>${escapeHtml(s.name)}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label for="f-status">Statut de publication</label>
          <select id="f-status">
            <option value="published" ${item.status !== 'draft' ? 'selected' : ''}>Publié (visible)</option>
            <option value="draft" ${item.status === 'draft' ? 'selected' : ''}>Brouillon (masqué)</option>
          </select>
        </div>
      </div>

      <div class="editor-grid-2">
        <div class="field">
          <label for="f-tags">Tags transversaux (séparés par des virgules)</label>
          <input id="f-tags" type="text" value="${escapeHtml((item.tags || []).join(', '))}" placeholder="créatif, gratuit, solo, 3d" />
        </div>
        <div class="field">
          <label for="f-rating">Badge coup de cœur</label>
          <select id="f-rating">
            <option value="" ${!item.rating ? 'selected' : ''}>Aucun</option>
            <option value="Pépite" ${item.rating === 'Pépite' ? 'selected' : ''}>Pépite</option>
            <option value="Incontournable" ${item.rating === 'Incontournable' ? 'selected' : ''}>Incontournable</option>
          </select>
        </div>
      </div>

      <div class="field">
        <label>Humeurs / Temps dispo associés</label>
        <div class="checkbox-row">
          ${adminState.data.moods
            .map(
              (m) => `<label class="checkbox-pill">
                <input type="checkbox" data-mood-check="${escapeHtml(m.id)}" ${(item.moods || []).includes(m.id) ? 'checked' : ''} />
                <span>${escapeHtml(m.label)}</span>
              </label>`
            )
            .join('')}
        </div>
      </div>
    </div>

    <div class="editor-section">
      <div class="editor-section-title">Badges pratiques</div>
      <div class="editor-grid-2">
        <div class="field">
          <label for="f-pricing">Modèle (Gratuit / Freemium / Payant)</label>
          <input id="f-pricing" type="text" value="${escapeHtml(item.badges?.pricing || '')}" />
        </div>
        <div class="field">
          <label for="f-lang">Langue (FR, EN, FR / EN, Universel...)</label>
          <input id="f-lang" type="text" value="${escapeHtml(item.badges?.language || '')}" />
        </div>
      </div>
      <div class="checkbox-row">
        <label class="checkbox-pill">
          <input id="f-account" type="checkbox" ${item.badges?.accountRequired ? 'checked' : ''} />
          <span>Compte requis</span>
        </label>
        <label class="checkbox-pill">
          <input id="f-mobile" type="checkbox" ${item.badges?.mobileFriendly ? 'checked' : ''} />
          <span>Compatible mobile</span>
        </label>
      </div>
    </div>

    <div class="editor-section">
      <div class="editor-section-title">Couverture, Couleur d'accent &amp; Galerie</div>

      <div id="cover-dropzone" class="dropzone">
        <strong>Glissez-déposez une image ici</strong> ou cliquez pour choisir un fichier.<br />
        <span style="font-size:12px; color:var(--text-muted);">Conversion WebP optimisée, rangement auto dans public/assets/images/ et extraction auto de la couleur d'accent.</span>
        <input id="cover-file-input" type="file" accept="image/*" hidden />
      </div>

      <div class="dropzone-preview-row">
        <img id="cover-preview-img" class="dropzone-thumb" src="${escapeHtml(resolveAdminImage(item.image))}" alt="Aperçu couverture" />
        <div style="flex:1;">
          <div class="field">
            <label for="f-image-url">Chemin local ou URL d'image externe</label>
            <input id="f-image-url" type="text" value="${escapeHtml(item.image || '')}" placeholder="assets/images/... ou https://..." />
          </div>
          <div class="field" style="margin-bottom:0;">
            <label for="f-accent">Couleur d'accent dynamique du Hero</label>
            <div class="color-row">
              <input id="f-accent-picker" type="color" value="${escapeHtml(item.accentColor || '#E07A5F')}" />
              <input id="f-accent" type="text" value="${escapeHtml(item.accentColor || '#E07A5F')}" style="max-width:130px; font-family:var(--font-mono);" />
            </div>
          </div>
        </div>
      </div>

      <div class="field" style="margin-top:18px;">
        <label>Galerie multi-images de la fiche (glisser-déposer ou URL)</label>
        <div style="display:flex; gap:8px;">
          <input id="gallery-url-input" type="text" placeholder="Coller une URL d'image supplémentaire..." />
          <button id="gallery-add-url-btn" class="btn btn--secondary btn--sm" type="button">Ajouter URL</button>
          <button id="gallery-upload-btn" class="btn btn--secondary btn--sm" type="button">+ Fichier</button>
          <input id="gallery-file-input" type="file" accept="image/*" hidden />
        </div>
        <div class="gallery-admin-list">
          ${gallery
            .map(
              (src, idx) => `<div class="gallery-admin-item">
                <img src="${escapeHtml(resolveAdminImage(src))}" alt="" />
                <button class="gallery-admin-remove" type="button" data-remove-gallery="${idx}" title="Retirer">×</button>
              </div>`
            )
            .join('')}
        </div>
      </div>
    </div>
  `;

  // Liaisons des champs
  const bindText = (sel, setter, refreshList = false) => {
    pane.querySelector(sel)?.addEventListener('input', (e) => {
      setter(e.target.value);
      markDirty(true);
      if (refreshList) renderItemsList(document.getElementById('admin-list-pane'));
    });
  };

  bindText('#f-title', (v) => {
    item.title = v;
    if (!item.slug || item.slug.startsWith('pepite-')) {
      item.slug = slugify(v);
      pane.querySelector('#f-slug').value = item.slug;
    }
  }, true);
  bindText('#f-slug', (v) => (item.slug = slugify(v)));
  bindText('#f-tagline', (v) => (item.tagline = v));
  bindText('#f-desc', (v) => (item.description = v));
  bindText('#f-editorial', (v) => (item.editorialNote = v));
  bindText('#f-url', (v) => (item.url = v));
  bindText('#f-embed', (v) => (item.embedUrl = v));
  bindText('#f-tags', (v) => {
    item.tags = v
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
  });
  bindText('#f-pricing', (v) => {
    item.badges = { ...(item.badges || {}), pricing: v };
  });
  bindText('#f-lang', (v) => {
    item.badges = { ...(item.badges || {}), language: v };
  });
  bindText('#f-image-url', (v) => {
    item.image = v.trim();
    pane.querySelector('#cover-preview-img').src = resolveAdminImage(item.image);
  }, true);

  pane.querySelector('#f-cat').addEventListener('change', (e) => {
    item.categoryId = e.target.value;
    const cat = getCategoryById(adminState.data, item.categoryId);
    item.subcategoryId = cat?.subcategories?.[0]?.id || '';
    markDirty(true);
    renderAll();
  });

  pane.querySelector('#f-subcat').addEventListener('change', (e) => {
    item.subcategoryId = e.target.value;
    markDirty(true);
  });

  pane.querySelector('#f-status').addEventListener('change', (e) => {
    item.status = e.target.value;
    markDirty(true);
    renderItemsList(document.getElementById('admin-list-pane'));
  });

  pane.querySelector('#f-rating').addEventListener('change', (e) => {
    item.rating = e.target.value;
    markDirty(true);
  });

  pane.querySelector('#f-account').addEventListener('change', (e) => {
    item.badges = { ...(item.badges || {}), accountRequired: e.target.checked };
    markDirty(true);
  });

  pane.querySelector('#f-mobile').addEventListener('change', (e) => {
    item.badges = { ...(item.badges || {}), mobileFriendly: e.target.checked };
    markDirty(true);
  });

  pane.querySelectorAll('[data-mood-check]').forEach((cb) => {
    cb.addEventListener('change', () => {
      const id = cb.dataset.moodCheck;
      const set = new Set(item.moods || []);
      if (cb.checked) set.add(id);
      else set.delete(id);
      item.moods = [...set];
      markDirty(true);
    });
  });

  const syncAccent = (hex) => {
    item.accentColor = hex;
    pane.querySelector('#f-accent').value = hex;
    pane.querySelector('#f-accent-picker').value = hex;
    applyDynamicAccent(hex);
    markDirty(true);
  };
  pane.querySelector('#f-accent-picker').addEventListener('input', (e) => syncAccent(e.target.value));
  pane.querySelector('#f-accent').addEventListener('change', (e) => syncAccent(e.target.value));

  // Drag & drop couverture
  const dropzone = pane.querySelector('#cover-dropzone');
  const fileInput = pane.querySelector('#cover-file-input');

  async function handleCoverFile(file) {
    if (!file || !file.type.startsWith('image/')) return;
    try {
      const processed = await processDroppedImage(file, item.slug || item.title);
      adminState.pendingImages.set(processed.relativePath, processed.blob);
      adminState.previewObjectUrls.set(processed.relativePath, processed.previewUrl);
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
        `Image convertie en WebP (${processed.width}×${processed.height}) + couleur d'accent ${processed.accentColor} extraite.`,
        'success'
      );
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  dropzone.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => handleCoverFile(fileInput.files?.[0]));
  dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('is-dragover');
  });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('is-dragover'));
  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('is-dragover');
    handleCoverFile(e.dataTransfer?.files?.[0]);
  });

  // Galerie multi-images
  pane.querySelector('#gallery-add-url-btn').addEventListener('click', () => {
    const val = pane.querySelector('#gallery-url-input').value.trim();
    if (!val) return;
    item.gallery = [...(item.gallery || []), val];
    markDirty(true);
    renderItemEditor(pane);
  });

  const galInput = pane.querySelector('#gallery-file-input');
  pane.querySelector('#gallery-upload-btn').addEventListener('click', () => galInput.click());
  galInput.addEventListener('change', async () => {
    const file = galInput.files?.[0];
    if (!file) return;
    try {
      const processed = await processDroppedImage(file, `${item.slug}-gal`);
      adminState.pendingImages.set(processed.relativePath, processed.blob);
      adminState.previewObjectUrls.set(processed.relativePath, processed.previewUrl);
      item.gallery = [...(item.gallery || []), processed.relativePath];
      markDirty(true);
      renderItemEditor(pane);
      showToast('Image ajoutée à la galerie (WebP).', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  pane.querySelectorAll('[data-remove-gallery]').forEach((btn) => {
    btn.addEventListener('click', () => {
      item.gallery.splice(Number(btn.dataset.removeGallery), 1);
      markDirty(true);
      renderItemEditor(pane);
    });
  });

  // Dupliquer & Supprimer
  pane.querySelector('#btn-duplicate-item').addEventListener('click', () => {
    const clone = structuredClone(item);
    const suffix = Date.now().toString(36).slice(-4);
    clone.id = `${item.id}-${suffix}`;
    clone.slug = `${item.slug}-${suffix}`;
    clone.title = `${item.title} (copie)`;
    clone.status = 'draft';
    adminState.data.items.unshift(clone);
    adminState.selectedItemId = clone.id;
    markDirty(true);
    renderAll();
    showToast('Fiche dupliquée en brouillon.', 'info');
  });

  pane.querySelector('#btn-delete-item').addEventListener('click', () => {
    if (!confirm(`Supprimer définitivement « ${item.title} » ?`)) return;
    adminState.data.items = adminState.data.items.filter((i) => i.id !== item.id);
    adminState.data.featuredIds = adminState.data.featuredIds.filter((id) => id !== item.id);
    adminState.selectedItemId = adminState.data.items[0]?.id || null;
    markDirty(true);
    renderAll();
    showToast('Pépite supprimée.', 'info');
  });
}

/* ==========================================================================
   ONGLET 2 : CATÉGORIES & SOUS-CATÉGORIES
   ========================================================================== */
function renderCategoriesList(pane) {
  const { categories } = adminState.data;
  pane.innerHTML = `
    <div class="admin-list-toolbar">
      <button id="btn-new-cat" class="btn btn--primary btn--sm" type="button" style="width:100%;">
        + Nouvelle catégorie
      </button>
    </div>
    <div id="cats-list-scroll" class="admin-list-scroll">
      ${categories
        .map(
          (cat, index) => `<div class="admin-list-card ${cat.id === adminState.selectedCategoryId ? 'is-selected' : ''}" data-cat-id="${escapeHtml(cat.id)}" data-index="${index}">
            <div class="admin-list-info">
              <div class="admin-list-title">${escapeHtml(cat.name)}</div>
              <div class="admin-list-meta">Format ${escapeHtml(cat.cardFormat || '16:9')} · ${(cat.subcategories || []).length} sous-cat.</div>
            </div>
            <div class="reorder-btns">
              <button class="reorder-btn" type="button" data-move-cat="${index}" data-dir="-1">▲</button>
              <button class="reorder-btn" type="button" data-move-cat="${index}" data-dir="1">▼</button>
            </div>
          </div>`
        )
        .join('')}
    </div>
  `;

  pane.querySelector('#btn-new-cat').addEventListener('click', () => {
    const id = `cat-${Date.now().toString(36).slice(-4)}`;
    adminState.data.categories.push({
      id,
      name: 'Nouvelle catégorie',
      icon: 'sparkles',
      description: '',
      cardFormat: '16:9',
      subcategories: []
    });
    adminState.selectedCategoryId = id;
    markDirty(true);
    renderAll();
  });

  pane.querySelectorAll('[data-cat-id]').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (e.target.closest('[data-move-cat]')) return;
      adminState.selectedCategoryId = el.dataset.catId;
      renderAll();
    });
  });

  pane.querySelectorAll('[data-move-cat]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const idx = Number(btn.dataset.moveCat);
      moveArrayItem(adminState.data.categories, idx, idx + Number(btn.dataset.dir));
      markDirty(true);
      renderAll();
    });
  });

  bindDragReorder(pane.querySelector('#cats-list-scroll'), '.admin-list-card', (from, to) => {
    moveArrayItem(adminState.data.categories, from, to);
    markDirty(true);
    renderAll();
  });
}

function renderCategoryEditor(pane) {
  const cat = adminState.data.categories.find((c) => c.id === adminState.selectedCategoryId);
  if (!cat) {
    pane.innerHTML = `<div class="empty-state">Sélectionnez une catégorie à modifier.</div>`;
    return;
  }

  pane.innerHTML = `
    <div class="editor-header-bar">
      <div>
        <div class="catalog-kicker">Catégorie</div>
        <h2 style="margin:0; font-family:var(--font-display); font-size:32px; font-weight:400;">${escapeHtml(cat.name)}</h2>
      </div>
      <button id="btn-delete-cat" class="btn btn--danger btn--sm" type="button">Supprimer</button>
    </div>

    <div class="editor-section">
      <div class="editor-grid-2">
        <div class="field">
          <label for="c-name">Nom</label>
          <input id="c-name" type="text" value="${escapeHtml(cat.name)}" />
        </div>
        <div class="field">
          <label for="c-format">Format des cartes</label>
          <select id="c-format">
            <option value="16:9" ${cat.cardFormat === '16:9' ? 'selected' : ''}>Paysage 16:9 (Jeux, Vidéos, Expériences)</option>
            <option value="1:1" ${cat.cardFormat === '1:1' ? 'selected' : ''}>Carré 1:1 (Outils)</option>
            <option value="3:4" ${cat.cardFormat === '3:4' ? 'selected' : ''}>Vertical 3:4 (Sites, Insolites)</option>
          </select>
        </div>
      </div>

      <div class="editor-grid-2">
        <div class="field">
          <label for="c-icon">Icône sidebar</label>
          <select id="c-icon">
            ${AVAILABLE_ICONS.map((ic) => `<option value="${ic}" ${cat.icon === ic ? 'selected' : ''}>${ic}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label for="c-desc">Description courte</label>
          <input id="c-desc" type="text" value="${escapeHtml(cat.description || '')}" />
        </div>
      </div>
    </div>

    <div class="editor-section">
      <div class="editor-section-title">Sous-catégories dépliables</div>
      <div id="subcats-container">
        ${(cat.subcategories || [])
          .map(
            (sub, idx) => `<div class="subcat-editor-row">
              <input type="text" data-sub-name="${idx}" value="${escapeHtml(sub.name)}" style="flex:1; padding:8px 10px; border-radius:8px; background:var(--bg-app); border:1px solid var(--border-medium);" />
              <button class="reorder-btn" type="button" data-move-sub="${idx}" data-dir="-1">▲</button>
              <button class="reorder-btn" type="button" data-move-sub="${idx}" data-dir="1">▼</button>
              <button class="btn btn--danger btn--sm" type="button" data-del-sub="${idx}">×</button>
            </div>`
          )
          .join('')}
      </div>
      <button id="btn-add-subcat" class="btn btn--secondary btn--sm" type="button" style="margin-top:8px;">+ Ajouter une sous-catégorie</button>
    </div>
  `;

  pane.querySelector('#c-name').addEventListener('input', (e) => {
    cat.name = e.target.value;
    markDirty(true);
    renderCategoriesList(document.getElementById('admin-list-pane'));
  });
  pane.querySelector('#c-format').addEventListener('change', (e) => {
    cat.cardFormat = e.target.value;
    markDirty(true);
    renderCategoriesList(document.getElementById('admin-list-pane'));
  });
  pane.querySelector('#c-icon').addEventListener('change', (e) => {
    cat.icon = e.target.value;
    markDirty(true);
  });
  pane.querySelector('#c-desc').addEventListener('input', (e) => {
    cat.description = e.target.value;
    markDirty(true);
  });

  pane.querySelectorAll('[data-sub-name]').forEach((input) => {
    input.addEventListener('input', (e) => {
      const idx = Number(input.dataset.subName);
      cat.subcategories[idx].name = e.target.value;
      markDirty(true);
    });
  });

  pane.querySelectorAll('[data-move-sub]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.moveSub);
      moveArrayItem(cat.subcategories, idx, idx + Number(btn.dataset.dir));
      markDirty(true);
      renderCategoryEditor(pane);
    });
  });

  pane.querySelectorAll('[data-del-sub]').forEach((btn) => {
    btn.addEventListener('click', () => {
      cat.subcategories.splice(Number(btn.dataset.delSub), 1);
      markDirty(true);
      renderAll();
    });
  });

  pane.querySelector('#btn-add-subcat').addEventListener('click', () => {
    cat.subcategories = cat.subcategories || [];
    cat.subcategories.push({
      id: `sub-${Date.now().toString(36).slice(-4)}`,
      name: 'Nouvelle sous-catégorie'
    });
    markDirty(true);
    renderAll();
  });

  pane.querySelector('#btn-delete-cat').addEventListener('click', () => {
    if (!confirm(`Supprimer la catégorie « ${cat.name} » ?`)) return;
    adminState.data.categories = adminState.data.categories.filter((c) => c.id !== cat.id);
    adminState.selectedCategoryId = adminState.data.categories[0]?.id || null;
    markDirty(true);
    renderAll();
  });
}

/* ==========================================================================
   ONGLET 3 : PÉPITES À LA UNE (HERO)
   ========================================================================== */
function renderFeaturedList(pane) {
  const { featuredIds, items } = adminState.data;
  const map = new Map(items.map((i) => [i.id, i]));

  pane.innerHTML = `
    <div class="admin-list-toolbar">
      <div style="font-size:12.5px; color:var(--text-secondary);">Glissez-déposez pour définir l'ordre du carrousel Hero sur l'accueil.</div>
    </div>
    <div id="featured-list-scroll" class="admin-list-scroll">
      ${featuredIds
        .map((id, index) => {
          const item = map.get(id);
          if (!item) return '';
          return `<div class="admin-list-card" data-index="${index}">
            <img class="admin-list-thumb" src="${escapeHtml(resolveAdminImage(item.image))}" alt="" />
            <div class="admin-list-info">
              <div class="admin-list-title">#${index + 1} · ${escapeHtml(item.title)}</div>
              <div class="admin-list-meta">Accent ${escapeHtml(item.accentColor)}</div>
            </div>
            <div class="reorder-btns">
              <button class="reorder-btn" type="button" data-move-feat="${index}" data-dir="-1">▲</button>
              <button class="reorder-btn" type="button" data-move-feat="${index}" data-dir="1">▼</button>
            </div>
            <button class="btn btn--danger btn--sm" type="button" data-remove-feat="${index}">×</button>
          </div>`;
        })
        .join('')}
    </div>
  `;

  pane.querySelectorAll('[data-move-feat]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.moveFeat);
      moveArrayItem(adminState.data.featuredIds, idx, idx + Number(btn.dataset.dir));
      markDirty(true);
      renderAll();
    });
  });

  pane.querySelectorAll('[data-remove-feat]').forEach((btn) => {
    btn.addEventListener('click', () => {
      adminState.data.featuredIds.splice(Number(btn.dataset.removeFeat), 1);
      markDirty(true);
      renderAll();
    });
  });

  bindDragReorder(pane.querySelector('#featured-list-scroll'), '.admin-list-card', (from, to) => {
    moveArrayItem(adminState.data.featuredIds, from, to);
    markDirty(true);
    renderAll();
  });
}

function renderFeaturedPicker(pane) {
  const featuredSet = new Set(adminState.data.featuredIds);
  const available = adminState.data.items.filter((i) => !featuredSet.has(i.id));

  pane.innerHTML = `
    <div class="editor-section">
      <div class="editor-section-title">Ajouter une pépite au carrousel Hero</div>
      ${
        available.length === 0
          ? `<div class="empty-state">Toutes vos pépites sont déjà à la une.</div>`
          : `<div style="display:grid; grid-template-columns:repeat(auto-fill, minmax(240px, 1fr)); gap:12px;">
              ${available
                .map(
                  (item) => `<div class="admin-list-card" style="cursor:default;">
                    <img class="admin-list-thumb" src="${escapeHtml(resolveAdminImage(item.image))}" alt="" />
                    <div class="admin-list-info">
                      <div class="admin-list-title">${escapeHtml(item.title)}</div>
                    </div>
                    <button class="btn btn--secondary btn--sm" type="button" data-add-feat="${escapeHtml(item.id)}">+ Ajouter</button>
                  </div>`
                )
                .join('')}
            </div>`
      }
    </div>
  `;

  pane.querySelectorAll('[data-add-feat]').forEach((btn) => {
    btn.addEventListener('click', () => {
      adminState.data.featuredIds.push(btn.dataset.addFeat);
      markDirty(true);
      renderAll();
    });
  });
}

/* ==========================================================================
   ONGLET 4 : PARAMÈTRES & SLOGAN
   ========================================================================== */
function renderSettingsEditor(pane) {
  const { site, moods } = adminState.data;
  pane.innerHTML = `
    <div class="editor-section">
      <div class="editor-section-title">Identité du site</div>
      <div class="editor-grid-2">
        <div class="field">
          <label for="s-name">Nom de la plateforme</label>
          <input id="s-name" type="text" value="${escapeHtml(site.name)}" />
        </div>
        <div class="field">
          <label for="s-accent">Couleur d'accent par défaut</label>
          <input id="s-accent" type="color" value="${escapeHtml(site.defaultAccent)}" />
        </div>
      </div>
      <div class="field">
        <label for="s-slogan">Slogan discret (affiché dans la sidebar et le titre de page)</label>
        <input id="s-slogan" type="text" value="${escapeHtml(site.slogan)}" />
      </div>
    </div>

    <div class="editor-section">
      <div class="editor-section-title">Humeurs &amp; filtres anti-ennui</div>
      ${moods
        .map(
          (m, idx) => `<div class="subcat-editor-row">
            <input type="text" data-mood-label="${idx}" value="${escapeHtml(m.label)}" style="flex:1; padding:8px 10px; border-radius:8px; background:var(--bg-app); border:1px solid var(--border-medium);" />
            <button class="btn btn--danger btn--sm" type="button" data-del-mood="${idx}">×</button>
          </div>`
        )
        .join('')}
      <button id="btn-add-mood" class="btn btn--secondary btn--sm" type="button" style="margin-top:8px;">+ Ajouter une humeur</button>
    </div>
  `;

  pane.querySelector('#s-name').addEventListener('input', (e) => {
    site.name = e.target.value;
    markDirty(true);
  });
  pane.querySelector('#s-slogan').addEventListener('input', (e) => {
    site.slogan = e.target.value;
    markDirty(true);
  });
  pane.querySelector('#s-accent').addEventListener('input', (e) => {
    site.defaultAccent = e.target.value;
    applyDynamicAccent(e.target.value);
    markDirty(true);
  });

  pane.querySelectorAll('[data-mood-label]').forEach((inp) => {
    inp.addEventListener('input', (e) => {
      moods[Number(inp.dataset.moodLabel)].label = e.target.value;
      markDirty(true);
    });
  });

  pane.querySelectorAll('[data-del-mood]').forEach((btn) => {
    btn.addEventListener('click', () => {
      moods.splice(Number(btn.dataset.delMood), 1);
      markDirty(true);
      renderSettingsEditor(pane);
    });
  });

  pane.querySelector('#btn-add-mood').addEventListener('click', () => {
    moods.push({
      id: `mood-${Date.now().toString(36).slice(-4)}`,
      label: 'Nouvelle humeur',
      icon: 'sparkles'
    });
    markDirty(true);
    renderSettingsEditor(pane);
  });
}

/* ==========================================================================
   PRÉVISUALISATION LIVE (CARTE / FICHE / HERO)
   ========================================================================== */
function openLivePreview() {
  const item =
    adminState.data.items.find((i) => i.id === adminState.selectedItemId) ||
    adminState.data.items[0];
  if (!item) {
    showToast('Aucun contenu à prévisualiser.', 'error');
    return;
  }

  const overlay = document.getElementById('admin-preview-overlay');
  const modal = document.getElementById('admin-preview-modal');
  const cat = getCategoryById(adminState.data, item.categoryId);
  let mode = 'card';

  function renderStage() {
    applyDynamicAccent(item.accentColor || adminState.data.site.defaultAccent);
    const imgSrc = resolveAdminImage(item.image);
    const ratioClass =
      cat?.cardFormat === '1:1' ? 'card--1-1' : cat?.cardFormat === '3:4' ? 'card--3-4' : 'card--16-9';

    let stageHtml = '';
    if (mode === 'card') {
      stageHtml = `<div style="display:flex; justify-content:center; padding:24px 0;">
        <div class="card ${ratioClass}">
          <div class="card-media">
            <img src="${escapeHtml(imgSrc)}" alt="${escapeHtml(item.title)}" />
            ${item.rating ? `<span class="card-rating-pill">${escapeHtml(item.rating)}</span>` : ''}
          </div>
          <div class="card-body">
            <h3 class="card-title">${escapeHtml(item.title)}</h3>
            <p class="card-tagline">${escapeHtml(item.tagline)}</p>
            <div class="card-meta-row"><span>${escapeHtml(cat?.name || '')}</span></div>
          </div>
        </div>
      </div>`;
    } else if (mode === 'hero') {
      stageHtml = `<section class="hero" style="min-height:420px; border-radius:14px;">
        <div class="hero-bg"><img src="${escapeHtml(imgSrc)}" alt="" /></div>
        <div class="hero-content">
          <div class="hero-eyebrow">Pépite à la une · ${escapeHtml(cat?.name || '')}</div>
          <h1 class="hero-title">${escapeHtml(item.title)}</h1>
          <p class="hero-tagline">${escapeHtml(item.tagline)}</p>
          <div class="hero-actions">
            <span class="btn btn--primary">Découvrir ↗</span>
            <span class="btn btn--secondary">Voir la fiche</span>
          </div>
        </div>
      </section>`;
    } else {
      stageHtml = `<div class="detail-modal" style="margin:0 auto;">
        <div class="detail-hero"><img src="${escapeHtml(imgSrc)}" alt="" /><div class="detail-hero-gradient"></div></div>
        <div class="detail-body">
          <h2 class="detail-title">${escapeHtml(item.title)}</h2>
          <p class="detail-tagline" style="margin-bottom:16px;">${escapeHtml(item.tagline)}</p>
          <p class="detail-description">${escapeHtml(item.description)}</p>
          ${item.editorialNote ? `<div class="editorial-box"><div class="editorial-box-label">Pourquoi c'est inlogique</div><p>« ${escapeHtml(item.editorialNote)} »</p></div>` : ''}
        </div>
      </div>`;
    }

    modal.innerHTML = `
      <div class="preview-topbar">
        <div class="preview-tabs">
          <button class="filter-chip ${mode === 'card' ? 'is-active' : ''}" type="button" data-prev-mode="card">Carte (${escapeHtml(cat?.cardFormat || '16:9')})</button>
          <button class="filter-chip ${mode === 'hero' ? 'is-active' : ''}" type="button" data-prev-mode="hero">Bannière Hero</button>
          <button class="filter-chip ${mode === 'modal' ? 'is-active' : ''}" type="button" data-prev-mode="modal">Fiche détaillée</button>
        </div>
        <button id="preview-close-btn" class="btn btn--secondary btn--sm" type="button">Fermer</button>
      </div>
      <div class="preview-stage">${stageHtml}</div>
    `;

    modal.querySelectorAll('[data-prev-mode]').forEach((b) => {
      b.addEventListener('click', () => {
        mode = b.dataset.prevMode;
        renderStage();
      });
    });
    modal.querySelector('#preview-close-btn').addEventListener('click', () => {
      overlay.hidden = true;
    });
  }

  overlay.hidden = false;
  renderStage();
}

/* ==========================================================================
   INITIALISATION STUDIO ADMIN
   ========================================================================== */
async function initAdmin() {
  document.querySelectorAll('[data-admin-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      adminState.activeTab = btn.dataset.adminTab;
      renderAll();
    });
  });

  document.getElementById('admin-save-btn').addEventListener('click', handleSave);
  document.getElementById('admin-preview-btn').addEventListener('click', openLivePreview);

  document.getElementById('admin-preview-overlay').addEventListener('click', (e) => {
    if (e.target.id === 'admin-preview-overlay') e.target.hidden = true;
  });

  document.getElementById('fs-pick-btn').addEventListener('click', async () => {
    try {
      const handle = await pickProjectDirectory();
      await connectDirectoryHandle(handle);
    } catch (err) {
      if (err?.name !== 'AbortError') showToast(err.message, 'error');
    }
  });

  document.getElementById('fs-reconnect-btn').addEventListener('click', async () => {
    if (adminState.storedHandle) {
      await connectDirectoryHandle(adminState.storedHandle);
    }
  });

  // Raccourci Ctrl+S
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      handleSave();
    }
  });

  // Avertissement avant fermeture si modifications non sauvegardées
  window.addEventListener('beforeunload', (e) => {
    if (adminState.isDirty) {
      e.preventDefault();
      e.returnValue = '';
    }
  });

  adminState.storedHandle = await getStoredDirectoryHandle();
  updateFsStatusUi();

  try {
    adminState.data = await loadContentData();
    adminState.selectedItemId = adminState.data.items[0]?.id || null;
    adminState.selectedCategoryId = adminState.data.categories[0]?.id || null;
    renderAll();
  } catch (err) {
    showToast(`Erreur de chargement initial : ${err.message}`, 'error');
  }
}

initAdmin();
