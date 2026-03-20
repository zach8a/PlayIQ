# Playbook UI Upgrade Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Upgrade the Playbook panel on both coach and player dashboards to a modern, category-grouped, card-based layout with full-screen viewer, search, and pin/unpin toggle.

**Architecture:** Three-layer change — (1) backend adds a pin-toggle PATCH endpoint; (2) CSS gets new card-grid, section-header, search-bar, and full-screen viewer styles; (3) both dashboards get reworked HTML + JS to render category sections, thumbnail cards, search, and the improved viewer. No new files are created; all changes are surgical edits to existing files.

**Tech Stack:** Node/Express + better-sqlite3 (backend), vanilla JS + Font Awesome 6.5 (frontend), existing CSS custom-property theme.

---

## File Map

| File | Change |
|------|--------|
| `backend/routes/playbook.js` | Add `PATCH /api/playbook/:id/pin` endpoint |
| `frontend/js/api.js` | Add `Playbook.togglePin(id)` |
| `frontend/css/styles.css` | Add card-grid, section-header, search, full-screen viewer, pin-btn styles |
| `frontend/coach-dashboard.html` | Replace playbook panel HTML + rewrite 10 JS functions |
| `frontend/player-dashboard.html` | Replace playbook panel HTML + rewrite 5 JS functions |

---

## Task 1: Backend — Pin Toggle Endpoint

**Files:**
- Modify: `backend/routes/playbook.js`

- [ ] **Step 1: Add `PATCH /api/playbook/:id/pin` route**

Insert before `module.exports` at the end of `backend/routes/playbook.js`:

```js
// PATCH /api/playbook/:id/pin — coach toggles pin
router.patch('/:id/pin', authenticateToken, (req, res) => {
  if (req.user.role !== 'coach') return res.status(403).json({ error: 'Coach access only' });
  const db = getDb();
  const entry = db.prepare('SELECT * FROM playbook WHERE id = ?').get(req.params.id);
  if (!entry) return res.status(404).json({ error: 'Not found' });
  if (entry.coach_id !== req.user.id) return res.status(403).json({ error: 'Not your entry' });
  const newPinned = entry.pinned ? 0 : 1;
  db.prepare('UPDATE playbook SET pinned = ? WHERE id = ?').run(newPinned, req.params.id);
  res.json({ success: true, pinned: newPinned });
});
```

- [ ] **Step 2: Verify server restarts without errors**

```bash
pkill -f "node.*server.js" 2>/dev/null; sleep 1; node /Users/zacharyochoa/PlayIQ/backend/server.js &
sleep 2; curl -s http://localhost:3001/api/playbook | head -c 50
```
Expected: JSON response (array), no crash.

---

## Task 2: API Client — togglePin

**Files:**
- Modify: `frontend/js/api.js` (Playbook namespace, lines 121-138)

- [ ] **Step 1: Add `togglePin` to the `Playbook` object**

In `frontend/js/api.js`, find the `Playbook` object and add after `delete(id)`:

```js
togglePin(id) { return apiFetch(`/playbook/${id}/pin`, { method: 'PATCH' }); },
```

---

## Task 3: CSS — New Playbook Styles

**Files:**
- Modify: `frontend/css/styles.css` (append new rules at end of file)

All rules below should be appended after the last existing line in `styles.css`.

- [ ] **Step 1: Add playbook search bar styles**

```css
/* ── Playbook Search ─────────────────────────────────────── */
.pb-search-bar {
  position: relative;
  flex: 1;
  min-width: 220px;
}
.pb-search-bar input {
  width: 100%;
  padding: 9px 14px 9px 38px;
  background: var(--bg-secondary);
  border: 1px solid var(--border);
  border-radius: 8px;
  color: var(--text-primary);
  font-size: 13px;
  transition: border-color 0.15s;
  box-sizing: border-box;
}
.pb-search-bar input:focus { outline: none; border-color: var(--accent-blue); }
.pb-search-bar .pb-search-icon {
  position: absolute;
  left: 12px;
  top: 50%;
  transform: translateY(-50%);
  color: var(--text-muted);
  font-size: 13px;
  pointer-events: none;
}
```

- [ ] **Step 2: Add category section header styles**

```css
/* ── Playbook Category Sections ─────────────────────────── */
.pb-section { margin-bottom: 36px; }
.pb-section-header {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 16px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--border);
}
.pb-section-header h3 {
  font-size: 15px;
  font-weight: 800;
  text-transform: uppercase;
  letter-spacing: 0.8px;
  color: var(--text-primary);
  margin: 0;
}
.pb-section-count {
  font-size: 11px;
  font-weight: 700;
  padding: 2px 8px;
  border-radius: 20px;
  background: var(--bg-secondary);
  color: var(--text-muted);
  border: 1px solid var(--border);
}
.pb-section-icon { font-size: 18px; }
```

- [ ] **Step 3: Add card grid styles**

```css
/* ── Playbook Card Grid ──────────────────────────────────── */
.pb-card-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: 18px;
}
.pb-card {
  background: var(--bg-card);
  border: 1px solid var(--border);
  border-radius: 12px;
  overflow: hidden;
  cursor: pointer;
  transition: transform 0.15s, border-color 0.15s, box-shadow 0.15s;
  display: flex;
  flex-direction: column;
}
.pb-card:hover {
  transform: translateY(-2px);
  border-color: var(--border-light);
  box-shadow: 0 8px 24px rgba(0,0,0,0.25);
}
.pb-card.pinned {
  border-color: rgba(255,215,0,0.4);
  box-shadow: 0 0 0 1px rgba(255,215,0,0.15);
}
.pb-card-thumb {
  width: 100%;
  height: 150px;
  background: var(--bg-secondary);
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  position: relative;
  flex-shrink: 0;
}
.pb-card-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.pb-card-thumb .pb-thumb-icon {
  font-size: 48px;
  opacity: 0.5;
}
.pb-card-thumb .pb-thumb-overlay {
  position: absolute;
  inset: 0;
  background: linear-gradient(to bottom, transparent 50%, rgba(0,0,0,0.5) 100%);
}
.pb-card-thumb .pb-pin-badge {
  position: absolute;
  top: 8px;
  left: 8px;
  background: rgba(255,215,0,0.9);
  color: #000;
  font-size: 11px;
  font-weight: 700;
  padding: 3px 8px;
  border-radius: 20px;
}
.pb-card-body {
  padding: 14px 16px;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.pb-card-title {
  font-size: 14px;
  font-weight: 700;
  color: var(--text-primary);
  line-height: 1.3;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.pb-card-meta {
  font-size: 11px;
  color: var(--text-muted);
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.pb-card-desc {
  font-size: 12px;
  color: var(--text-secondary);
  line-height: 1.5;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.pb-card-footer {
  padding: 10px 16px;
  border-top: 1px solid var(--border);
  display: flex;
  align-items: center;
  gap: 8px;
}
.pb-pin-btn {
  background: none;
  border: 1px solid var(--border);
  border-radius: 6px;
  color: var(--text-muted);
  cursor: pointer;
  font-size: 12px;
  padding: 4px 10px;
  transition: all 0.15s;
}
.pb-pin-btn:hover { border-color: rgba(255,215,0,0.5); color: var(--accent-gold); }
.pb-pin-btn.pinned { border-color: rgba(255,215,0,0.5); color: var(--accent-gold); background: rgba(255,215,0,0.08); }
@media (max-width: 640px) {
  .pb-card-grid { grid-template-columns: 1fr; }
}
```

- [ ] **Step 4: Add full-screen viewer modal styles**

```css
/* ── Playbook Full-Screen Viewer ─────────────────────────── */
.pb-viewer-overlay {
  position: fixed;
  inset: 0;
  background: rgba(0,0,0,0.95);
  z-index: 600;
  display: flex;
  flex-direction: column;
}
.pb-viewer-toolbar {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 16px;
  background: rgba(255,255,255,0.04);
  border-bottom: 1px solid rgba(255,255,255,0.08);
  flex-shrink: 0;
}
.pb-viewer-toolbar-title {
  font-size: 14px;
  font-weight: 700;
  color: #fff;
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pb-viewer-btn {
  background: rgba(255,255,255,0.08);
  border: 1px solid rgba(255,255,255,0.12);
  border-radius: 7px;
  color: #fff;
  cursor: pointer;
  font-size: 13px;
  font-weight: 600;
  padding: 7px 14px;
  transition: background 0.15s;
  flex-shrink: 0;
}
.pb-viewer-btn:hover { background: rgba(255,255,255,0.15); }
.pb-viewer-btn.close-btn { color: #f87171; border-color: rgba(248,113,113,0.3); }
.pb-viewer-content {
  flex: 1;
  overflow: auto;
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding: 20px;
}
.pb-viewer-content img {
  max-width: 100%;
  height: auto;
  border-radius: 4px;
  transition: transform 0.2s;
  transform-origin: top center;
}
.pb-viewer-content embed,
.pb-viewer-content iframe {
  width: 100%;
  min-height: calc(100vh - 80px);
  border: none;
}
.pb-viewer-content video {
  max-width: 100%;
  max-height: calc(100vh - 80px);
  border-radius: 4px;
}
.pb-zoom-controls {
  display: flex;
  align-items: center;
  gap: 6px;
}
.pb-zoom-level {
  font-size: 12px;
  color: rgba(255,255,255,0.6);
  min-width: 42px;
  text-align: center;
}
```

---

## Task 4: Coach Dashboard — Playbook Panel HTML

**Files:**
- Modify: `frontend/coach-dashboard.html`

- [ ] **Step 1: Replace the filter bar + entries list HTML**

Find the block starting with `<!-- Filter bar -->` in the coach playbook panel and replace with:

```html
  <!-- Search + Filter bar -->
  <div style="display:flex;gap:10px;align-items:center;margin-bottom:16px;flex-wrap:wrap;">
    <div class="pb-search-bar">
      <i class="fa-solid fa-magnifying-glass pb-search-icon"></i>
      <input type="text" id="pb-search" placeholder="Search playbooks..." oninput="renderPlaybook()">
    </div>
    <div class="playbook-filters" id="pb-filters" style="margin-bottom:0;flex-wrap:wrap;gap:6px;">
      <div class="filter-chip active" data-filter="all" data-filter-type="cat" onclick="filterPlaybook('all','cat',this)">All</div>
      <div class="filter-chip" data-filter="pinned" data-filter-type="cat" onclick="filterPlaybook('pinned','cat',this)">📌 Pinned</div>
      <div class="filter-chip" data-filter="Run Plays" data-filter-type="cat" onclick="filterPlaybook('Run Plays','cat',this)">🏃 Run Plays</div>
      <div class="filter-chip" data-filter="Pass Plays" data-filter-type="cat" onclick="filterPlaybook('Pass Plays','cat',this)">🎯 Pass Plays</div>
      <div class="filter-chip" data-filter="7-on-7 Plays" data-filter-type="cat" onclick="filterPlaybook('7-on-7 Plays','cat',this)">7v7 Plays</div>
      <div class="filter-chip" data-filter="Game Plans" data-filter-type="cat" onclick="filterPlaybook('Game Plans','cat',this)">📋 Game Plans</div>
      <div class="filter-chip" data-filter="General" data-filter-type="cat" onclick="filterPlaybook('General','cat',this)">📋 General</div>
      <span style="margin-left:auto;font-size:13px;color:var(--text-muted);" id="pb-count"></span>
    </div>
  </div>

  <div id="pb-entries-list"></div>
</div>
```

---

## Task 5: Coach Dashboard — Playbook JavaScript

**Files:**
- Modify: `frontend/coach-dashboard.html` (JS section)

All JS function changes are within the `<script>` block of coach-dashboard.html.

- [ ] **Step 1: Replace `renderPlaybook()` with category-section renderer**

Find the existing `function renderPlaybook()` and replace it entirely with:

```js
function renderPlaybook() {
  const el = document.getElementById('pb-entries-list');
  const q = (document.getElementById('pb-search')?.value || '').toLowerCase().trim();
  let list = pbAllEntries;

  // Search filter
  if (q) list = list.filter(e => e.title.toLowerCase().includes(q));

  // Category / pinned filter
  if (pbCurrentCatFilter === 'pinned') {
    list = list.filter(e => e.pinned);
  } else if (pbCurrentCatFilter !== 'all') {
    list = list.filter(e => (e.play_category || 'General') === pbCurrentCatFilter);
  }

  document.getElementById('pb-count').textContent = `${list.length} entr${list.length !== 1 ? 'ies' : 'y'}`;

  if (!list.length) {
    el.innerHTML = `<div class="empty-state"><div class="empty-icon">📚</div><p>${pbCurrentCatFilter === 'all' && !q ? 'No playbook entries yet. Add your first one above.' : 'No entries match.'}</p></div>`;
    return;
  }

  // If a specific category is active (or search), just show a flat grid
  if (pbCurrentCatFilter !== 'all' || q) {
    el.innerHTML = `<div class="pb-card-grid">${list.map(e => buildPbCard(e, true)).join('')}</div>`;
    return;
  }

  // Group by: Pinned first, then by category
  const CAT_ORDER = ['Run Plays', 'Pass Plays', '7-on-7 Plays', 'Game Plans', 'General'];
  const CAT_ICONS = { 'Run Plays':'🏃', 'Pass Plays':'🎯', '7-on-7 Plays':'7️⃣', 'Game Plans':'📋', 'General':'📁' };
  const CAT_COLORS = {
    'Run Plays': 'var(--accent-green)',
    'Pass Plays': 'var(--accent-blue)',
    '7-on-7 Plays': 'var(--accent-gold)',
    'Game Plans': '#a855f7',
    'General': 'var(--text-muted)',
  };

  const pinned = list.filter(e => e.pinned);
  const sections = [];

  if (pinned.length) {
    sections.push({ label: 'Pinned Plays', icon: '📌', color: 'var(--accent-gold)', items: pinned });
  }

  for (const cat of CAT_ORDER) {
    const items = list.filter(e => !e.pinned && (e.play_category || 'General') === cat);
    if (items.length) sections.push({ label: cat, icon: CAT_ICONS[cat], color: CAT_COLORS[cat], items });
  }

  el.innerHTML = sections.map(s => `
    <div class="pb-section">
      <div class="pb-section-header">
        <span class="pb-section-icon">${s.icon}</span>
        <h3 style="color:${s.color}">${s.label}</h3>
        <span class="pb-section-count">${s.items.length}</span>
      </div>
      <div class="pb-card-grid">${s.items.map(e => buildPbCard(e, true)).join('')}</div>
    </div>
  `).join('');
}
```

- [ ] **Step 2: Replace `buildPlaybookCard()` with new `buildPbCard()`**

Find the existing `function buildPlaybookCard(e, isCoach)` and replace it entirely. Also rename all calls from `buildPlaybookCard` to `buildPbCard` (there should be none outside renderPlaybook after this change).

```js
function buildPbCard(e, isCoach) {
  const iconMap = { image:'🖼️', pdf:'📄', video:'🎬', doc:'📝', file:'📎' };
  const fileIcon = e.file_category ? (iconMap[e.file_category] || '📎') : '📢';
  const fileUrl = e.file_category ? `/api/playbook/file/${e.id}` : null;

  // Thumbnail
  let thumbHtml = `<div class="pb-thumb-icon">${fileIcon}</div>`;
  if (e.file_category === 'image' && fileUrl) {
    thumbHtml = `<img src="${fileUrl}" alt="${e.title}" loading="lazy" onerror="this.style.display='none'">`;
  } else if (e.file_category === 'pdf') {
    thumbHtml = `<div class="pb-thumb-icon">📄</div>`;
  } else if (e.file_category === 'video') {
    thumbHtml = `<div class="pb-thumb-icon">🎬</div>`;
  }

  const catSlug = (e.play_category || 'General').toLowerCase().replace(/[^a-z]/g, '-').replace(/-+/g, '-');
  const canOpen = !!fileUrl;
  const clickAttr = canOpen ? `onclick="openPbViewer(${e.id})"` : '';

  const isOwn = isCoach && e.coach_name === user.username;

  return `
    <div class="pb-card ${e.pinned ? 'pinned' : ''}" id="pb-card-${e.id}">
      <div class="pb-card-thumb" ${clickAttr} style="${canOpen ? 'cursor:pointer;' : ''}">
        ${thumbHtml}
        ${e.pinned ? '<span class="pb-pin-badge">📌 Pinned</span>' : ''}
        ${canOpen ? '<div class="pb-thumb-overlay"></div>' : ''}
      </div>
      <div class="pb-card-body" ${clickAttr} style="${canOpen ? 'cursor:pointer;' : ''}">
        <div class="pb-card-title">${e.title}</div>
        <div class="pb-card-meta">
          <span class="play-cat-badge ${catSlug}">${e.play_category || 'General'}</span>
          ${e.week_label ? `<span class="week-badge">${e.week_label}</span>` : ''}
          <span>${formatDate(e.created_at)}</span>
        </div>
        ${e.description ? `<div class="pb-card-desc">${e.description}</div>` : ''}
      </div>
      <div class="pb-card-footer" onclick="event.stopPropagation()">
        ${e.file_category ? `<a href="/api/playbook/download/${e.id}" class="btn btn-secondary btn-sm" download style="font-size:12px;">⬇️ Download</a>` : ''}
        ${isOwn ? `
          <button class="pb-pin-btn ${e.pinned ? 'pinned' : ''}" onclick="togglePbPin(${e.id},this)" title="${e.pinned ? 'Unpin' : 'Pin'}">
            📌 ${e.pinned ? 'Unpin' : 'Pin'}
          </button>
          <button class="btn btn-sm" style="margin-left:auto;color:var(--accent);border:1px solid rgba(230,57,70,0.3);background:none;font-size:12px;" onclick="deletePlaybookEntry(${e.id},this)">Delete</button>
        ` : ''}
      </div>
    </div>`;
}
```

- [ ] **Step 3: Add `togglePbPin()` function**

Add after the `deletePlaybookEntry` function:

```js
async function togglePbPin(id, btn) {
  btn.disabled = true;
  try {
    const res = await Playbook.togglePin(id);
    const entry = pbAllEntries.find(e => e.id === id);
    if (entry) entry.pinned = res.pinned;
    renderPlaybook();
  } catch (err) { alert(err.message); btn.disabled = false; }
}
```

- [ ] **Step 4: Add `openPbViewer()` and `closePbViewer()` functions**

Add after `togglePbPin`:

```js
let _pbViewerZoom = 1;

function openPbViewer(id) {
  const e = pbAllEntries.find(x => x.id === id);
  if (!e || !e.file_category) return;
  _pbViewerZoom = 1;

  const fileUrl = `/api/playbook/file/${id}`;
  const dlUrl   = `/api/playbook/download/${id}`;

  let contentHtml = '';
  if (e.file_category === 'image') {
    contentHtml = `<img id="pb-viewer-img" src="${fileUrl}" alt="${e.title}" style="transform:scale(1);transition:transform 0.2s;transform-origin:top center;max-width:100%;height:auto;">`;
  } else if (e.file_category === 'pdf') {
    contentHtml = `<embed src="${fileUrl}#toolbar=1&navpanes=0&scrollbar=1" type="application/pdf" style="width:100%;min-height:calc(100vh - 80px);border:none;">`;
  } else if (e.file_category === 'video') {
    contentHtml = `<video controls autoplay style="max-width:100%;max-height:calc(100vh - 80px);border-radius:6px;"><source src="${fileUrl}" type="${e.file_type}">Your browser does not support video.</video>`;
  }

  const isImg = e.file_category === 'image';
  const zoomControls = isImg ? `
    <div class="pb-zoom-controls">
      <button class="pb-viewer-btn" onclick="pbZoom(-0.25)">−</button>
      <span class="pb-zoom-level" id="pb-zoom-label">100%</span>
      <button class="pb-viewer-btn" onclick="pbZoom(0.25)">+</button>
    </div>` : '';

  const overlay = document.createElement('div');
  overlay.className = 'pb-viewer-overlay';
  overlay.id = 'pb-viewer';
  overlay.innerHTML = `
    <div class="pb-viewer-toolbar">
      <span class="pb-viewer-toolbar-title">${e.title}</span>
      ${zoomControls}
      <a href="${dlUrl}" class="pb-viewer-btn" download>⬇️ Download</a>
      <button class="pb-viewer-btn close-btn" onclick="closePbViewer()">✕ Close</button>
    </div>
    <div class="pb-viewer-content" id="pb-viewer-content">${contentHtml}</div>`;

  overlay.addEventListener('keydown', ev => { if (ev.key === 'Escape') closePbViewer(); });
  document.body.appendChild(overlay);
  document.body.style.overflow = 'hidden';
  overlay.focus();
}

function closePbViewer() {
  const v = document.getElementById('pb-viewer');
  if (v) v.remove();
  document.body.style.overflow = '';
}

function pbZoom(delta) {
  _pbViewerZoom = Math.max(0.25, Math.min(4, _pbViewerZoom + delta));
  const img = document.getElementById('pb-viewer-img');
  if (img) img.style.transform = `scale(${_pbViewerZoom})`;
  const lbl = document.getElementById('pb-zoom-label');
  if (lbl) lbl.textContent = `${Math.round(_pbViewerZoom * 100)}%`;
}
```

- [ ] **Step 5: Remove `openLightbox` function references from coach dashboard**

The old `openLightbox` function in `buildPlaybookCard` is no longer called from the new card. The lightbox function can remain (it's used as a standalone helper), but `buildPlaybookCard` no longer exists. Confirm no stale reference remains by searching for `openLightbox` in coach-dashboard.html — it should only appear in the function definition.

---

## Task 6: Player Dashboard — Playbook Panel HTML

**Files:**
- Modify: `frontend/player-dashboard.html`

- [ ] **Step 1: Replace player playbook panel HTML**

Find the `<div id="panel-playbook" class="panel-section">` block in player-dashboard.html and replace its filter bar section with:

```html
<div id="panel-playbook" class="panel-section">
  <div class="page-header">
    <h1>📚 Playbooks</h1>
    <p>Play diagrams, install materials, and game plans from your coaches.</p>
  </div>

  <!-- Search + Filter bar -->
  <div style="display:flex;gap:10px;align-items:center;margin-bottom:16px;flex-wrap:wrap;">
    <div class="pb-search-bar">
      <i class="fa-solid fa-magnifying-glass pb-search-icon"></i>
      <input type="text" id="pb-player-search" placeholder="Search playbooks..." oninput="renderPlayerPlaybook()">
    </div>
    <div class="playbook-filters" id="pb-player-filters" style="margin-bottom:0;flex-wrap:wrap;gap:6px;">
      <div class="filter-chip active" data-filter="all" data-filter-type="cat" onclick="filterPlayerPlaybook('all','cat',this)">All</div>
      <div class="filter-chip" data-filter="pinned" data-filter-type="cat" onclick="filterPlayerPlaybook('pinned','cat',this)">📌 Pinned</div>
      <div class="filter-chip" data-filter="Run Plays" data-filter-type="cat" onclick="filterPlayerPlaybook('Run Plays','cat',this)">🏃 Run Plays</div>
      <div class="filter-chip" data-filter="Pass Plays" data-filter-type="cat" onclick="filterPlayerPlaybook('Pass Plays','cat',this)">🎯 Pass Plays</div>
      <div class="filter-chip" data-filter="7-on-7 Plays" data-filter-type="cat" onclick="filterPlayerPlaybook('7-on-7 Plays','cat',this)">7v7 Plays</div>
      <div class="filter-chip" data-filter="Game Plans" data-filter-type="cat" onclick="filterPlayerPlaybook('Game Plans','cat',this)">📋 Game Plans</div>
      <div class="filter-chip" data-filter="General" data-filter-type="cat" onclick="filterPlayerPlaybook('General','cat',this)">📋 General</div>
      <span style="margin-left:auto;font-size:13px;color:var(--text-muted);" id="pb-player-count"></span>
    </div>
  </div>

  <div id="pb-player-list"><div class="loading"><div class="spinner"></div> Loading playbook...</div></div>
</div>
```

---

## Task 7: Player Dashboard — Playbook JavaScript

**Files:**
- Modify: `frontend/player-dashboard.html` (JS section)

- [ ] **Step 1: Replace `renderPlayerPlaybook()` with category-section renderer**

Find the existing `function renderPlayerPlaybook()` and replace it entirely:

```js
function renderPlayerPlaybook() {
  const el = document.getElementById('pb-player-list');
  const q = (document.getElementById('pb-player-search')?.value || '').toLowerCase().trim();
  let list = pbPlayerEntries;

  if (q) list = list.filter(e => e.title.toLowerCase().includes(q));

  if (pbPlayerFilter === 'pinned') {
    list = list.filter(e => e.pinned);
  } else if (pbPlayerFilter !== 'all') {
    list = list.filter(e => (e.play_category || 'General') === pbPlayerFilter);
  }

  document.getElementById('pb-player-count').textContent = `${list.length} entr${list.length !== 1 ? 'ies' : 'y'}`;

  if (!list.length) {
    el.innerHTML = `<div class="empty-state"><div class="empty-icon">📚</div><p>${pbPlayerFilter === 'all' && !q ? 'No playbook entries yet.' : 'No entries match.'}</p></div>`;
    return;
  }

  if (pbPlayerFilter !== 'all' || q) {
    el.innerHTML = `<div class="pb-card-grid">${list.map(e => buildPlayerPbCard(e)).join('')}</div>`;
    return;
  }

  const CAT_ORDER = ['Run Plays', 'Pass Plays', '7-on-7 Plays', 'Game Plans', 'General'];
  const CAT_ICONS = { 'Run Plays':'🏃', 'Pass Plays':'🎯', '7-on-7 Plays':'7️⃣', 'Game Plans':'📋', 'General':'📁' };
  const CAT_COLORS = {
    'Run Plays': 'var(--accent-green)',
    'Pass Plays': 'var(--accent-blue)',
    '7-on-7 Plays': 'var(--accent-gold)',
    'Game Plans': '#a855f7',
    'General': 'var(--text-muted)',
  };

  const pinned = list.filter(e => e.pinned);
  const sections = [];

  if (pinned.length) sections.push({ label: 'Pinned Plays', icon: '📌', color: 'var(--accent-gold)', items: pinned });

  for (const cat of CAT_ORDER) {
    const items = list.filter(e => !e.pinned && (e.play_category || 'General') === cat);
    if (items.length) sections.push({ label: cat, icon: CAT_ICONS[cat], color: CAT_COLORS[cat], items });
  }

  el.innerHTML = sections.map(s => `
    <div class="pb-section">
      <div class="pb-section-header">
        <span class="pb-section-icon">${s.icon}</span>
        <h3 style="color:${s.color}">${s.label}</h3>
        <span class="pb-section-count">${s.items.length}</span>
      </div>
      <div class="pb-card-grid">${s.items.map(e => buildPlayerPbCard(e)).join('')}</div>
    </div>
  `).join('');
}
```

- [ ] **Step 2: Replace `buildPlayerPlaybookCard()` with `buildPlayerPbCard()`**

Find the existing `function buildPlayerPlaybookCard(e)` and replace it entirely. Also update all calls to use `buildPlayerPbCard`:

```js
function buildPlayerPbCard(e) {
  const iconMap = { image:'🖼️', pdf:'📄', video:'🎬', doc:'📝', file:'📎' };
  const fileIcon = e.file_category ? (iconMap[e.file_category] || '📎') : '📢';
  const fileUrl = e.file_category ? `/api/playbook/file/${e.id}` : null;
  const canOpen = !!fileUrl;

  let thumbHtml = `<div class="pb-thumb-icon">${fileIcon}</div>`;
  if (e.file_category === 'image' && fileUrl) {
    thumbHtml = `<img src="${fileUrl}" alt="${e.title}" loading="lazy" onerror="this.style.display='none'">`;
  }

  const catSlug = (e.play_category || 'General').toLowerCase().replace(/[^a-z]/g, '-').replace(/-+/g, '-');
  const clickAttr = canOpen ? `onclick="openPlayerViewer(${e.id})"` : '';

  return `
    <div class="pb-card ${e.pinned ? 'pinned' : ''}" id="pb-player-card-${e.id}">
      <div class="pb-card-thumb" ${clickAttr} style="${canOpen ? 'cursor:pointer;' : ''}">
        ${thumbHtml}
        ${e.pinned ? '<span class="pb-pin-badge">📌 Pinned</span>' : ''}
        ${canOpen ? '<div class="pb-thumb-overlay"></div>' : ''}
      </div>
      <div class="pb-card-body" ${clickAttr} style="${canOpen ? 'cursor:pointer;' : ''}">
        <div class="pb-card-title">${e.title}</div>
        <div class="pb-card-meta">
          <span class="play-cat-badge ${catSlug}">${e.play_category || 'General'}</span>
          ${e.week_label ? `<span class="week-badge">${e.week_label}</span>` : ''}
          <span>${formatDateTime(e.created_at)}</span>
        </div>
        ${e.description ? `<div class="pb-card-desc">${e.description}</div>` : ''}
      </div>
      ${fileUrl ? `<div class="pb-card-footer" onclick="event.stopPropagation()">
        <a href="/api/playbook/download/${e.id}" class="btn btn-secondary btn-sm" download style="font-size:12px;">⬇️ Download</a>
      </div>` : ''}
    </div>`;
}
```

- [ ] **Step 3: Add `openPlayerViewer()` and `closePlayerViewer()` functions**

Find the existing `openViewer` function (or `pbLightbox`) in player-dashboard.html and replace/add:

```js
let _pbPlayerZoom = 1;
let _pbViewStart = 0;

function openPlayerViewer(id) {
  const e = pbPlayerEntries.find(x => x.id === id);
  if (!e || !e.file_category) return;
  _pbPlayerZoom = 1;
  _pbViewStart = Date.now();

  const fileUrl = `/api/playbook/file/${id}`;
  const dlUrl   = `/api/playbook/download/${id}`;

  let contentHtml = '';
  if (e.file_category === 'image') {
    contentHtml = `<img id="pb-player-img" src="${fileUrl}" alt="${e.title}" style="transform:scale(1);transition:transform 0.2s;transform-origin:top center;max-width:100%;height:auto;">`;
  } else if (e.file_category === 'pdf') {
    contentHtml = `<embed src="${fileUrl}#toolbar=1&navpanes=0&scrollbar=1" type="application/pdf" style="width:100%;min-height:calc(100vh - 80px);border:none;">`;
  } else if (e.file_category === 'video') {
    contentHtml = `<video controls autoplay style="max-width:100%;max-height:calc(100vh - 80px);border-radius:6px;"><source src="${fileUrl}" type="${e.file_type}">Your browser does not support video.</video>`;
  }

  const isImg = e.file_category === 'image';
  const zoomControls = isImg ? `
    <div class="pb-zoom-controls">
      <button class="pb-viewer-btn" onclick="pbPlayerZoom(-0.25)">−</button>
      <span class="pb-zoom-level" id="pb-player-zoom-label">100%</span>
      <button class="pb-viewer-btn" onclick="pbPlayerZoom(0.25)">+</button>
    </div>` : '';

  const overlay = document.createElement('div');
  overlay.className = 'pb-viewer-overlay';
  overlay.id = 'pb-player-viewer';
  overlay.innerHTML = `
    <div class="pb-viewer-toolbar">
      <span class="pb-viewer-toolbar-title">${e.title}</span>
      ${zoomControls}
      <a href="${dlUrl}" class="pb-viewer-btn" download>⬇️ Download</a>
      <button class="pb-viewer-btn close-btn" onclick="closePlayerViewer(${id})">✕ Close</button>
    </div>
    <div class="pb-viewer-content">${contentHtml}</div>`;

  document.body.appendChild(overlay);
  document.body.style.overflow = 'hidden';
  document.addEventListener('keydown', _pbEscHandler);
}

function _pbEscHandler(e) { if (e.key === 'Escape') { const v = document.getElementById('pb-player-viewer'); if (v) closePlayerViewer(); } }

function closePlayerViewer(id) {
  const v = document.getElementById('pb-player-viewer');
  if (v) v.remove();
  document.body.style.overflow = '';
  document.removeEventListener('keydown', _pbEscHandler);
  if (id && _pbViewStart) {
    const dur = Math.round((Date.now() - _pbViewStart) / 1000);
    if (dur > 2) Playbook.logView(id, dur).catch(() => {});
    _pbViewStart = 0;
  }
}

function pbPlayerZoom(delta) {
  _pbPlayerZoom = Math.max(0.25, Math.min(4, _pbPlayerZoom + delta));
  const img = document.getElementById('pb-player-img');
  if (img) img.style.transform = `scale(${_pbPlayerZoom})`;
  const lbl = document.getElementById('pb-player-zoom-label');
  if (lbl) lbl.textContent = `${Math.round(_pbPlayerZoom * 100)}%`;
}
```

- [ ] **Step 4: Remove old `openViewer` and `pbLightbox` functions from player-dashboard**

Search player-dashboard.html for `function openViewer` and `function pbLightbox` — delete both since `openPlayerViewer` replaces them. Also remove any `onclick="openViewer(...)` or `onclick="pbLightbox(..."` references that may exist in old card builders (they won't exist after Step 2 replaces `buildPlayerPlaybookCard`).

---

## Task 8: Final Verification

- [ ] **Step 1: Restart server and smoke test**

```bash
pkill -f "node.*server.js" 2>/dev/null; sleep 1; node /Users/zacharyochoa/PlayIQ/backend/server.js &
sleep 2; curl -s http://localhost:3001/api/playbook | python3 -c "import sys,json; d=json.load(sys.stdin); print(f'OK: {len(d)} entries')"
```

Expected: `OK: N entries`

- [ ] **Step 2: Manual browser checklist**

Open http://localhost:3001 and verify:

**Coach view:**
- [ ] Playbook panel shows category sections with headers
- [ ] Pinned Plays section appears first (if any are pinned)
- [ ] Each card shows thumbnail (image) or icon (PDF/video/doc)
- [ ] Pin/Unpin button works — section re-renders
- [ ] Delete button works
- [ ] Search bar filters cards in real-time
- [ ] Category filter chips work
- [ ] Clicking card with file opens full-screen viewer
- [ ] Zoom in/out works for images
- [ ] Escape key closes viewer
- [ ] Download button works
- [ ] Upload form still works (file + text-only)

**Player view:**
- [ ] Playbook panel shows category sections
- [ ] Pinned plays appear first
- [ ] Cards are clickable, open full-screen viewer
- [ ] Zoom works for images
- [ ] View duration is logged on close
- [ ] Search and filter chips work

**Mobile (resize browser to <640px):**
- [ ] Cards stack to single column
- [ ] Search bar and filter chips wrap properly
- [ ] Viewer toolbar items wrap or remain usable

---

## Notes

- The `openViewer` function in player-dashboard may be referenced in `showPanel` or elsewhere — check after deletion and update any remaining references.
- `buildPlaybookCard` on the coach side is only called from `renderPlaybook`. After renaming to `buildPbCard`, confirm no other call sites remain.
- The old `playbook-entry` CSS classes remain in `styles.css` — they are now unused but harmless to leave in place.
- The `Playbook.togglePin` call in `api.js` must exist before coach-dashboard attempts to call it.
