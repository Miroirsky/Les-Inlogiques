/**
 * Palette de recherche instantanée (accessible via sidebar & Ctrl+K / Cmd+K)
 */

import { escapeHtml, getCategoryById, getPublishedItems, resolveAssetUrl } from './content.js';

export function initSearchPalette(getData, onSelectItem) {
  const overlay = document.getElementById('search-modal-overlay');
  const input = document.getElementById('search-palette-input');
  const resultsEl = document.getElementById('search-palette-results');
  const countEl = document.getElementById('search-count-label');
  const closeBtn = document.getElementById('search-close-btn');

  let currentResults = [];
  let selectedIndex = 0;

  function open() {
    overlay.hidden = false;
    input.value = '';
    selectedIndex = 0;
    renderResults('');
    setTimeout(() => input.focus(), 10);
  }

  function close() {
    overlay.hidden = true;
  }

  function scoreItem(item, data, query) {
    if (!query) return 1;
    const q = query.toLowerCase();
    const cat = getCategoryById(data, item.categoryId);
    const moodLabels = (item.moods || [])
      .map((id) => data.moods.find((m) => m.id === id)?.label || '')
      .join(' ');

    let score = 0;
    if (item.title.toLowerCase().includes(q)) score += 10;
    if ((item.tagline || '').toLowerCase().includes(q)) score += 5;
    if ((item.tags || []).some((t) => t.toLowerCase().includes(q))) score += 6;
    if ((cat?.name || '').toLowerCase().includes(q)) score += 4;
    if (moodLabels.toLowerCase().includes(q)) score += 4;
    if ((item.description || '').toLowerCase().includes(q)) score += 2;
    return score;
  }

  function renderResults(query) {
    const data = getData();
    if (!data) return;
    const trimmed = query.trim();

    currentResults = getPublishedItems(data)
      .map((item) => ({ item, score: scoreItem(item, data, trimmed) }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 12)
      .map((entry) => entry.item);

    if (selectedIndex >= currentResults.length) selectedIndex = 0;

    countEl.textContent = `${currentResults.length} résultat${currentResults.length > 1 ? 's' : ''}`;

    if (currentResults.length === 0) {
      resultsEl.innerHTML = `<div class="empty-state" style="padding: 32px 16px;">Aucune pépite trouvée pour « ${escapeHtml(trimmed)} ».</div>`;
      return;
    }

    resultsEl.innerHTML = currentResults
      .map((item, idx) => {
        const cat = getCategoryById(data, item.categoryId);
        return `<button class="search-result-item ${idx === selectedIndex ? 'is-selected' : ''}" type="button" data-search-slug="${escapeHtml(item.slug)}">
          <img class="search-result-thumb" src="${escapeHtml(resolveAssetUrl(item.image))}" alt="" />
          <div class="search-result-info">
            <div class="search-result-title">${escapeHtml(item.title)}</div>
            <div class="search-result-sub">${escapeHtml(cat?.name || '')} · ${escapeHtml(item.tagline)}</div>
          </div>
        </button>`;
      })
      .join('');

    resultsEl.querySelectorAll('[data-search-slug]').forEach((btn) => {
      btn.addEventListener('click', () => {
        close();
        onSelectItem(btn.dataset.searchSlug);
      });
    });
  }

  input.addEventListener('input', () => {
    selectedIndex = 0;
    renderResults(input.value);
  });

  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (currentResults.length) {
        selectedIndex = (selectedIndex + 1) % currentResults.length;
        renderResults(input.value);
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (currentResults.length) {
        selectedIndex = (selectedIndex - 1 + currentResults.length) % currentResults.length;
        renderResults(input.value);
      }
    } else if (e.key === 'Enter' && currentResults[selectedIndex]) {
      e.preventDefault();
      const slug = currentResults[selectedIndex].slug;
      close();
      onSelectItem(slug);
    } else if (e.key === 'Escape') {
      close();
    }
  });

  closeBtn?.addEventListener('click', close);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) close();
  });

  ['nav-search-btn', 'sidebar-search-icon', 'floating-search-btn'].forEach((id) => {
    document.getElementById(id)?.addEventListener('click', open);
  });

  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (overlay.hidden) open();
      else close();
    }
  });

  return { open, close };
}
