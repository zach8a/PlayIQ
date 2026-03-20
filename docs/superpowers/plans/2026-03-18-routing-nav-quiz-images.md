# Routing, Navigation & Quiz Image Upload — Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix route persistence on refresh, coach Home button, remove duplicate sidebar item, reorder player sidebar, separate Installs from Playbooks into distinct panels, and add per-question image upload in the quiz builder.

**Architecture:** Pure frontend changes for items 1–5 (routing/nav/panels). Item 6 (quiz images) adds image-upload UI to the quiz builder leveraging the already-existing `/api/assignments/ref-image` endpoint and `reference_image` column. No new backend endpoints needed. The Installs/Playbooks separation reuses the same `Playbook.getAll()` API call but renders two distinct panels, each filtering by `play_category`.

**Tech Stack:** Vanilla JS, HTML, Express static serving, existing css custom-property theme, Font Awesome 6.5, existing `Assignments.uploadRefImage` / `Assignments.refImageUrl` API helpers.

---

## File Map

| File | Change |
|------|--------|
| `frontend/js/api.js` | Coach nav: Home→`?panel=feed`, Installs→`?panel=installs` |
| `frontend/coach-dashboard.html` | Remove sidebar Home Feed btn; add panel-installs HTML; new Installs JS; update showPanel/loadPanel; update renderPlaybook to exclude General |
| `frontend/player-dashboard.html` | Move My Profile to top of sidebar; add panel-installs HTML + sidebar btn; new player Installs JS; update renderPlayerPlaybook to exclude General; add image display to quiz question renderer |

---

## Task 1: api.js — Fix Coach Nav Links

**Files:**
- Modify: `frontend/js/api.js`

The coach nav links array currently has:
```js
[['coach-dashboard.html','fa-house','Home'],
 ['coach-dashboard.html?panel=playbook','fa-book','Playbooks'],
 ['coach-dashboard.html?panel=playbook','fa-screwdriver-wrench','Installs']]
```

- [ ] **Step 1: Update coach nav links**

Find the `links` assignment inside `setupNav` in `frontend/js/api.js` and replace the coach array:

```js
const links = isCoach
  ? [
      ['coach-dashboard.html?panel=feed',     'fa-house',            'Home'],
      ['coach-dashboard.html?panel=playbook', 'fa-book',             'Playbooks'],
      ['coach-dashboard.html?panel=installs', 'fa-screwdriver-wrench','Installs'],
    ]
  : [['player-dashboard.html','fa-house','Home'],['player-dashboard.html?panel=playbook','fa-book','Playbooks'],['leaderboard.html','fa-trophy','Leaderboard']];
```

- [ ] **Step 2: Verify** — open coach-dashboard, confirm clicking Home nav shows feed, clicking Installs doesn't navigate to playbook panel (it navigates to `?panel=installs`, which will 404 on `getElementById` until Task 2 adds the panel — that's fine to verify nav URL is correct first).

---

## Task 2: Coach Dashboard — Remove Sidebar Home Feed, Add Installs Panel HTML

**Files:**
- Modify: `frontend/coach-dashboard.html` (HTML section)

- [ ] **Step 1: Remove sidebar "Home Feed" button**

Find in the sidebar section:
```html
      <button class="sidebar-link active" data-panel="feed" onclick="showPanel('feed',this)">
        <i class="fa-solid fa-house sidebar-icon"></i> Home Feed
      </button>
```
Delete this button entirely. The feed panel will now only be accessible via the top nav "Home" link.

- [ ] **Step 2: Remove the `active` class from the next sidebar item**

Since the feed button was the only `active` one, check what the new first sidebar button is and remove any stale `active` class from HTML (the JS will set the correct active state at boot). Confirm the sidebar section still has `<div class="sidebar-label">Coach Tools</div>` as the first child.

- [ ] **Step 3: Add panel-installs HTML**

After the closing `</div>` of `panel-playbook`, add:

```html
<!-- INSTALLS PANEL -->
<div id="panel-installs" class="panel-section">
  <div class="page-header">
    <h1>🛠️ Installs</h1>
    <p>Weekly and game-specific install materials for your team.</p>
  </div>

  <!-- Upload Form -->
  <div class="card" style="margin-bottom:28px;max-width:700px;" id="inst-upload-card">
    <h3 style="font-size:16px;font-weight:700;margin-bottom:18px;">Add Install Material</h3>
    <div id="inst-alert"></div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:14px;">
      <div class="form-group" style="grid-column:1/-1;">
        <label class="form-label">Title *</label>
        <input type="text" id="inst-title" class="form-input" placeholder="e.g. Week 5 Install — Spread Offense">
      </div>
      <div class="form-group">
        <label class="form-label">Week / Label</label>
        <input type="text" id="inst-week" class="form-input" placeholder="e.g. Week 5, Spring Ball">
      </div>
      <div class="form-group">
        <label class="form-label">Options</label>
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:14px;padding-top:10px;">
          <input type="checkbox" id="inst-pinned" style="accent-color:var(--accent-gold);width:16px;height:16px;">
          <span>📌 Pin to top</span>
        </label>
      </div>
      <div class="form-group" style="grid-column:1/-1;">
        <label class="form-label">Notes / Description</label>
        <textarea id="inst-desc" class="form-input" rows="3" placeholder="Add coaching notes, key points, or context..."></textarea>
      </div>
    </div>
    <!-- Drop Zone -->
    <div class="form-group">
      <label class="form-label">File (optional — images, PDF, video, Word, PowerPoint)</label>
      <div class="upload-zone" id="inst-dropzone">
        <input type="file" id="inst-file" accept="image/*,.pdf,.doc,.docx,.ppt,.pptx,.mp4,.mov,.webm,.txt" onchange="onInstFileSelected(this)">
        <div class="upload-icon">📎</div>
        <div class="upload-label">Click to browse or drag & drop</div>
        <div class="upload-hint">Images · PDF · Word · PowerPoint · Video · Up to 100MB</div>
      </div>
      <div id="inst-file-info" style="display:none;" class="selected-file-info">
        <span id="inst-file-icon" style="font-size:20px;"></span>
        <span class="sf-name" id="inst-file-name"></span>
        <span class="sf-size" id="inst-file-size"></span>
        <button class="selected-file-clear" onclick="clearInstFile()" title="Remove file">✕</button>
      </div>
      <div class="upload-progress" id="inst-progress">
        <div class="upload-progress-bar" id="inst-progress-bar"></div>
      </div>
    </div>
    <div style="display:flex;gap:10px;justify-content:flex-end;">
      <button class="btn btn-secondary" onclick="resetInstForm()">Clear</button>
      <button class="btn btn-primary" onclick="uploadInstallEntry()" id="btn-inst-upload">📤 Post to Installs</button>
    </div>
  </div>

  <!-- Search + Filter bar -->
  <div style="display:flex;gap:10px;align-items:center;margin-bottom:16px;flex-wrap:wrap;">
    <div class="pb-search-bar">
      <i class="fa-solid fa-magnifying-glass pb-search-icon"></i>
      <input type="text" id="inst-search" placeholder="Search installs..." oninput="renderInstalls()">
    </div>
    <div class="playbook-filters" id="inst-filters" style="margin-bottom:0;flex-wrap:wrap;gap:6px;">
      <div class="filter-chip active" data-filter="all" onclick="filterInstalls('all',this)">All</div>
      <div class="filter-chip" data-filter="pinned" onclick="filterInstalls('pinned',this)">📌 Pinned</div>
      <span style="margin-left:auto;font-size:13px;color:var(--text-muted);" id="inst-count"></span>
    </div>
  </div>

  <div id="inst-entries-list"></div>
</div>
```

---

## Task 3: Coach Dashboard — Installs JavaScript + showPanel/loadPanel Updates

**Files:**
- Modify: `frontend/coach-dashboard.html` (JS section)

- [ ] **Step 1: Update `loadPanel` to handle 'installs'**

Find `async function loadPanel(name)` and add the installs case:
```js
  else if (name === 'installs') loadInstalls();
```

- [ ] **Step 2: Add installs state variables**

Near the existing `let pbAllEntries = [];` and `let pbCurrentCatFilter = 'all';` declarations, add:
```js
let installEntries = [];
let instCurrentFilter = 'all';
```

- [ ] **Step 3: Add `loadInstalls()` function**

Add after `loadPlaybook()`:
```js
async function loadInstalls() {
  panelLoaded['installs'] = true;
  document.getElementById('inst-entries-list').innerHTML = '<div class="loading"><div class="spinner"></div> Loading installs...</div>';
  try {
    installEntries = (await Playbook.getAll()).filter(e => (e.play_category || 'General') === 'General');
    renderInstalls();
  } catch (err) {
    document.getElementById('inst-entries-list').innerHTML = `<div class="alert alert-error">${err.message}</div>`;
  }
}

function filterInstalls(filter, chip) {
  instCurrentFilter = filter;
  document.querySelectorAll('#inst-filters .filter-chip').forEach(c => c.classList.remove('active'));
  chip.classList.add('active');
  renderInstalls();
}

function renderInstalls() {
  const el = document.getElementById('inst-entries-list');
  const q = (document.getElementById('inst-search')?.value || '').toLowerCase().trim();
  let list = installEntries;
  if (q) list = list.filter(e => e.title.toLowerCase().includes(q));
  if (instCurrentFilter === 'pinned') list = list.filter(e => e.pinned);
  document.getElementById('inst-count').textContent = `${list.length} entr${list.length !== 1 ? 'ies' : 'y'}`;
  if (!list.length) {
    el.innerHTML = `<div class="empty-state"><div class="empty-icon">🛠️</div><p>${!q && instCurrentFilter === 'all' ? 'No install materials yet. Add your first one above.' : 'No entries match.'}</p></div>`;
    return;
  }
  const pinned = list.filter(e => e.pinned);
  const rest   = list.filter(e => !e.pinned);
  const sections = [];
  if (pinned.length) sections.push({ label: 'Pinned', icon: '📌', color: 'var(--accent-gold)', items: pinned });
  if (rest.length)   sections.push({ label: 'All Installs', icon: '🛠️', color: 'var(--text-muted)', items: rest });
  el.innerHTML = sections.map(s => `
    <div class="pb-section">
      <div class="pb-section-header">
        <span class="pb-section-icon">${s.icon}</span>
        <h3 style="color:${s.color}">${s.label}</h3>
        <span class="pb-section-count">${s.items.length}</span>
      </div>
      <div class="pb-card-grid">${s.items.map(e => buildInstallCard(e)).join('')}</div>
    </div>
  `).join('');
}

function buildInstallCard(e) {
  const iconMap = { image:'🖼️', pdf:'📄', video:'🎬', doc:'📝', file:'📎' };
  const fileIcon = e.file_category ? (iconMap[e.file_category] || '📎') : '📢';
  const fileUrl = e.file_category ? `/api/playbook/file/${e.id}` : null;
  let thumbHtml = `<div class="pb-thumb-icon">${fileIcon}</div>`;
  if (e.file_category === 'image' && fileUrl) {
    thumbHtml = `<img src="${fileUrl}" alt="${e.title}" loading="lazy" onerror="this.style.display='none'">`;
  }
  const canOpen = !!fileUrl;
  const clickAttr = canOpen ? `onclick="openInstViewer(${e.id})"` : '';
  const isOwn = e.coach_name === user.username;
  return `
    <div class="pb-card ${e.pinned ? 'pinned' : ''}" id="inst-card-${e.id}">
      <div class="pb-card-thumb" ${clickAttr} style="${canOpen ? 'cursor:pointer;' : ''}">
        ${thumbHtml}
        ${e.pinned ? '<span class="pb-pin-badge">📌 Pinned</span>' : ''}
        ${canOpen ? '<div class="pb-thumb-overlay"></div>' : ''}
      </div>
      <div class="pb-card-body" ${clickAttr} style="${canOpen ? 'cursor:pointer;' : ''}">
        <div class="pb-card-title">${e.title}</div>
        <div class="pb-card-meta">
          ${e.week_label ? `<span class="week-badge">${e.week_label}</span>` : ''}
          <span>${formatDate(e.created_at)}</span>
        </div>
        ${e.description ? `<div class="pb-card-desc">${e.description}</div>` : ''}
      </div>
      <div class="pb-card-footer" onclick="event.stopPropagation()">
        ${e.file_category ? `<a href="/api/playbook/download/${e.id}" class="btn btn-secondary btn-sm" download style="font-size:12px;">⬇️ Download</a>` : ''}
        ${isOwn ? `
          <button class="pb-pin-btn ${e.pinned ? 'pinned' : ''}" onclick="toggleInstPin(${e.id},this)">📌 ${e.pinned ? 'Unpin' : 'Pin'}</button>
          <button class="btn btn-sm" style="margin-left:auto;color:var(--accent);border:1px solid rgba(230,57,70,0.3);background:none;font-size:12px;" onclick="deleteInstallEntry(${e.id},this)">Delete</button>
        ` : ''}
      </div>
    </div>`;
}

function openInstViewer(id) {
  const e = installEntries.find(x => x.id === id);
  if (!e || !e.file_category) return;
  // Reuse the viewer overlay — same structure as pbViewer
  const fileUrl = `/api/playbook/file/${id}`;
  const dlUrl   = `/api/playbook/download/${id}`;
  let contentHtml = '';
  if (e.file_category === 'image') {
    contentHtml = `<img id="inst-viewer-img" src="${fileUrl}" alt="${e.title}" style="transform:scale(1);transition:transform 0.2s;transform-origin:top center;max-width:100%;height:auto;">`;
  } else if (e.file_category === 'pdf') {
    contentHtml = `<embed src="${fileUrl}#toolbar=1&navpanes=0&scrollbar=1" type="application/pdf" style="width:100%;min-height:calc(100vh - 80px);border:none;">`;
  } else if (e.file_category === 'video') {
    contentHtml = `<video controls autoplay style="max-width:100%;max-height:calc(100vh - 80px);border-radius:6px;"><source src="${fileUrl}" type="${e.file_type}">Your browser does not support video.</video>`;
  }
  const isImg = e.file_category === 'image';
  let _zoom = 1;
  const overlay = document.createElement('div');
  overlay.className = 'pb-viewer-overlay';
  overlay.id = 'inst-viewer';
  overlay.innerHTML = `
    <div class="pb-viewer-toolbar">
      <span class="pb-viewer-toolbar-title">${e.title}</span>
      ${isImg ? `<div class="pb-zoom-controls"><button class="pb-viewer-btn" id="inst-zoom-out">−</button><span class="pb-zoom-level" id="inst-zoom-label">100%</span><button class="pb-viewer-btn" id="inst-zoom-in">+</button></div>` : ''}
      <a href="${dlUrl}" class="pb-viewer-btn" download>⬇️ Download</a>
      <button class="pb-viewer-btn close-btn" onclick="document.getElementById('inst-viewer').remove();document.body.style.overflow=''">✕ Close</button>
    </div>
    <div class="pb-viewer-content">${contentHtml}</div>`;
  if (isImg) {
    overlay.querySelector('#inst-zoom-in').onclick  = () => { _zoom = Math.min(4, _zoom+0.25); overlay.querySelector('#inst-viewer-img').style.transform=`scale(${_zoom})`; overlay.querySelector('#inst-zoom-label').textContent=Math.round(_zoom*100)+'%'; };
    overlay.querySelector('#inst-zoom-out').onclick = () => { _zoom = Math.max(0.25,_zoom-0.25); overlay.querySelector('#inst-viewer-img').style.transform=`scale(${_zoom})`; overlay.querySelector('#inst-zoom-label').textContent=Math.round(_zoom*100)+'%'; };
  }
  overlay.addEventListener('keydown', ev => { if (ev.key === 'Escape') { overlay.remove(); document.body.style.overflow=''; } });
  document.body.appendChild(overlay);
  document.body.style.overflow = 'hidden';
}

async function toggleInstPin(id, btn) {
  btn.disabled = true;
  try {
    const res = await Playbook.togglePin(id);
    const entry = installEntries.find(e => e.id === id);
    if (entry) entry.pinned = res.pinned;
    renderInstalls();
  } catch (err) { alert(err.message); btn.disabled = false; }
}

async function deleteInstallEntry(id, btn) {
  if (!confirm('Delete this install entry and its file?')) return;
  btn.disabled = true;
  try {
    await Playbook.delete(id);
    installEntries = installEntries.filter(e => e.id !== id);
    renderInstalls();
  } catch (err) { alert(err.message); btn.disabled = false; }
}
```

- [ ] **Step 4: Add install file upload helpers**

Add after the install JS above:
```js
function onInstFileSelected(input) {
  const file = input.files[0];
  if (!file) { clearInstFile(); return; }
  document.getElementById('inst-dropzone').classList.add('has-file');
  document.getElementById('inst-file-info').style.display = 'flex';
  document.getElementById('inst-file-name').textContent = file.name;
  document.getElementById('inst-file-size').textContent = formatFileSize(file.size);
  document.getElementById('inst-file-icon').textContent = getFileIcon(file.type);
}
function clearInstFile() {
  document.getElementById('inst-file').value = '';
  document.getElementById('inst-file-info').style.display = 'none';
  document.getElementById('inst-dropzone').classList.remove('has-file');
}
function resetInstForm() {
  document.getElementById('inst-title').value = '';
  document.getElementById('inst-desc').value = '';
  document.getElementById('inst-week').value = '';
  document.getElementById('inst-pinned').checked = false;
  clearInstFile();
}
async function uploadInstallEntry() {
  const title = document.getElementById('inst-title').value.trim();
  if (!title) { showAlert('inst-alert', 'Title is required.', 'error'); return; }
  const btn = document.getElementById('btn-inst-upload');
  btnState(btn, 'loading', 'Uploading...');
  const formData = new FormData();
  formData.append('title', title);
  formData.append('description', document.getElementById('inst-desc').value.trim());
  formData.append('week_label', document.getElementById('inst-week').value.trim());
  formData.append('pinned', document.getElementById('inst-pinned').checked ? '1' : '0');
  formData.append('play_category', 'General');
  const fileInput = document.getElementById('inst-file');
  const hasFile = !!fileInput.files[0];
  let ticker = null;
  if (hasFile) {
    formData.append('file', fileInput.files[0]);
    const prog = document.getElementById('inst-progress');
    const bar  = document.getElementById('inst-progress-bar');
    prog.style.display = 'block';
    let pct = 0;
    ticker = setInterval(() => { pct = Math.min(pct + 8, 85); bar.style.width = pct + '%'; }, 150);
  }
  try {
    const entry = await Playbook.upload(formData);
    if (ticker) { clearInterval(ticker); document.getElementById('inst-progress-bar').style.width = '100%'; setTimeout(() => { document.getElementById('inst-progress').style.display='none'; document.getElementById('inst-progress-bar').style.width='0%'; }, 500); }
    installEntries.unshift(entry);
    resetInstForm();
    renderInstalls();
    btnState(btn, 'success', 'Posted!');
    showAlert('inst-alert', 'Install posted!', 'success');
  } catch (err) {
    if (ticker) { clearInterval(ticker); document.getElementById('inst-progress').style.display='none'; }
    btnState(btn, 'error', '✖ Error — try again');
    showAlert('inst-alert', err.message, 'error');
  }
}
```

- [ ] **Step 5: Set up drag-and-drop for installs dropzone**

After the existing drag-drop setup for `pb-dropzone`, add:
```js
const instDz = document.getElementById('inst-dropzone');
if (instDz) {
  instDz.addEventListener('dragover', e => { e.preventDefault(); instDz.classList.add('dragover'); });
  instDz.addEventListener('dragleave', () => instDz.classList.remove('dragover'));
  instDz.addEventListener('drop', e => {
    e.preventDefault();
    instDz.classList.remove('dragover');
    const file = e.dataTransfer.files[0];
    if (file) {
      const input = document.getElementById('inst-file');
      const dt = new DataTransfer();
      dt.items.add(file);
      input.files = dt.files;
      onInstFileSelected(input);
    }
  });
}
```

- [ ] **Step 6: Update `renderPlaybook()` to exclude General category**

In the existing `renderPlaybook()` function, change the section that filters `pbAllEntries` to exclude General entries (since General now belongs to Installs panel):

Find the section:
```js
  const CAT_ORDER = ['Run Plays', 'Pass Plays', '7-on-7 Plays', 'Game Plans', 'General'];
```

Replace the `CAT_ORDER` and `CAT_ICONS`/`CAT_COLORS` to remove General:
```js
  const CAT_ORDER = ['Run Plays', 'Pass Plays', '7-on-7 Plays', 'Game Plans'];
  const CAT_ICONS = { 'Run Plays':'🏃', 'Pass Plays':'🎯', '7-on-7 Plays':'7️⃣', 'Game Plans':'📋' };
  const CAT_COLORS = {
    'Run Plays': 'var(--accent-green)',
    'Pass Plays': 'var(--accent-blue)',
    '7-on-7 Plays': 'var(--accent-gold)',
    'Game Plans': '#a855f7',
  };
```

Also, filter out General entries from `pbAllEntries` at the top of `renderPlaybook()`. Change:
```js
  let list = pbAllEntries;
```
to:
```js
  let list = pbAllEntries.filter(e => (e.play_category || 'General') !== 'General');
```

Also update `loadPlaybook()` to exclude General entries:
```js
async function loadPlaybook() {
  panelLoaded['playbook'] = true;
  document.getElementById('pb-entries-list').innerHTML = '<div class="loading"><div class="spinner"></div> Loading playbooks...</div>';
  try {
    pbAllEntries = (await Playbook.getAll()).filter(e => (e.play_category || 'General') !== 'General');
    renderPlaybook();
  } catch (err) {
    document.getElementById('pb-entries-list').innerHTML = `<div class="alert alert-error">${err.message}</div>`;
  }
}
```

Also update the filter chips for the Playbooks panel — remove the "General" chip from `pb-filters` in the HTML:
```html
<!-- Remove this line from pb-filters: -->
<div class="filter-chip" data-filter="General" data-filter-type="cat" onclick="filterPlaybook('General','cat',this)">📋 General</div>
```

- [ ] **Step 7: Update upload form in Playbooks panel to exclude General category**

In the coach upload form (`#pb-category` select) inside `panel-playbook`, remove the `General / Installs` option since those now go to the Installs panel:
```html
<select id="pb-category" class="form-input form-select">
  <option value="Run Plays">Run Plays</option>
  <option value="Pass Plays">Pass Plays</option>
  <option value="7-on-7 Plays">7-on-7 Plays</option>
  <option value="Game Plans">Game Plans</option>
</select>
```

Also update `resetPbForm()` to default to 'Run Plays' instead of 'General':
```js
document.getElementById('pb-category').value = 'Run Plays';
```

---

## Task 4: Player Dashboard — Profile to Top + Installs Panel

**Files:**
- Modify: `frontend/player-dashboard.html`

- [ ] **Step 1: Move "My Profile" to top of sidebar**

Find the sidebar section. The current order is:
1. Home Feed
2. My Assignments
3. My Progress
4. My Profile
5. (Learn section) Playbooks
6. Leaderboard

Move "My Profile" to be the FIRST item, above "Home Feed":

```html
<div class="sidebar-section">
  <div class="sidebar-label">Menu</div>
  <button class="sidebar-link" data-panel="profile" onclick="showPanel('profile',this)">
    <i class="fa-solid fa-user sidebar-icon"></i> My Profile
  </button>
  <button class="sidebar-link active" data-panel="feed" onclick="showPanel('feed',this)">
    <i class="fa-solid fa-house sidebar-icon"></i> Home Feed
    <span id="badge-feed" class="notif-badge"></span>
  </button>
  <button class="sidebar-link" data-panel="assignments" onclick="showPanel('assignments',this)">
    <i class="fa-solid fa-clipboard-list sidebar-icon"></i> My Assignments
    <span id="badge-assignments" class="notif-badge"></span>
  </button>
  <button class="sidebar-link" data-panel="progress" onclick="showPanel('progress',this)">
    <i class="fa-solid fa-chart-line sidebar-icon"></i> My Progress
  </button>
</div>
<div class="sidebar-section">
  <div class="sidebar-label">Learn</div>
  <button class="sidebar-link" data-panel="playbook" onclick="showPanel('playbook',this)">
    <i class="fa-solid fa-book sidebar-icon"></i> Playbooks
    <span id="badge-playbook" class="notif-badge"></span>
  </button>
  <button class="sidebar-link" data-panel="installs" onclick="showPanel('installs',this)">
    <i class="fa-solid fa-screwdriver-wrench sidebar-icon"></i> Installs
    <span id="badge-installs" class="notif-badge" style="display:none;"></span>
  </button>
  <a class="sidebar-link" href="/leaderboard.html"><i class="fa-solid fa-trophy sidebar-icon"></i> Leaderboard</a>
</div>
```

- [ ] **Step 2: Add player installs panel HTML**

After the closing `</div>` of `panel-playbook`, add:

```html
<div id="panel-installs" class="panel-section">
  <div class="page-header">
    <h1>🛠️ Installs</h1>
    <p>Weekly and game-specific install materials from your coaches.</p>
  </div>

  <!-- Search + Filter bar -->
  <div style="display:flex;gap:10px;align-items:center;margin-bottom:16px;flex-wrap:wrap;">
    <div class="pb-search-bar">
      <i class="fa-solid fa-magnifying-glass pb-search-icon"></i>
      <input type="text" id="inst-player-search" placeholder="Search installs..." oninput="renderPlayerInstalls()">
    </div>
    <div class="playbook-filters" id="inst-player-filters" style="margin-bottom:0;flex-wrap:wrap;gap:6px;">
      <div class="filter-chip active" data-filter="all" onclick="filterPlayerInstalls('all',this)">All</div>
      <div class="filter-chip" data-filter="pinned" onclick="filterPlayerInstalls('pinned',this)">📌 Pinned</div>
      <span style="margin-left:auto;font-size:13px;color:var(--text-muted);" id="inst-player-count"></span>
    </div>
  </div>

  <div id="inst-player-list"><div class="loading"><div class="spinner"></div> Loading installs...</div></div>
</div>
```

- [ ] **Step 3: Add player installs JavaScript**

In the JS section of player-dashboard.html, add after the player playbook JS:

```js
let installsPlayerLoaded = false;
let playerInstallEntries = [];
let instPlayerFilter = 'all';

async function loadPlayerInstalls() {
  installsPlayerLoaded = true;
  document.getElementById('inst-player-list').innerHTML = '<div class="loading"><div class="spinner"></div> Loading...</div>';
  try {
    playerInstallEntries = (await Playbook.getAll()).filter(e => (e.play_category || 'General') === 'General');
    renderPlayerInstalls();
  } catch (err) {
    document.getElementById('inst-player-list').innerHTML = `<div class="alert alert-error">${err.message}</div>`;
  }
}

function filterPlayerInstalls(filter, chip) {
  instPlayerFilter = filter;
  document.querySelectorAll('#inst-player-filters .filter-chip').forEach(c => c.classList.remove('active'));
  chip.classList.add('active');
  renderPlayerInstalls();
}

function renderPlayerInstalls() {
  const el = document.getElementById('inst-player-list');
  const q = (document.getElementById('inst-player-search')?.value || '').toLowerCase().trim();
  let list = playerInstallEntries;
  if (q) list = list.filter(e => e.title.toLowerCase().includes(q));
  if (instPlayerFilter === 'pinned') list = list.filter(e => e.pinned);
  document.getElementById('inst-player-count').textContent = `${list.length} entr${list.length !== 1 ? 'ies' : 'y'}`;
  if (!list.length) {
    el.innerHTML = `<div class="empty-state"><div class="empty-icon">🛠️</div><p>${!q && instPlayerFilter === 'all' ? 'No install materials yet.' : 'No entries match.'}</p></div>`;
    return;
  }
  const pinned = list.filter(e => e.pinned);
  const rest   = list.filter(e => !e.pinned);
  const sections = [];
  if (pinned.length) sections.push({ label: 'Pinned', icon: '📌', color: 'var(--accent-gold)', items: pinned });
  if (rest.length)   sections.push({ label: 'All Installs', icon: '🛠️', color: 'var(--text-muted)', items: rest });
  el.innerHTML = sections.map(s => `
    <div class="pb-section">
      <div class="pb-section-header">
        <span class="pb-section-icon">${s.icon}</span>
        <h3 style="color:${s.color}">${s.label}</h3>
        <span class="pb-section-count">${s.items.length}</span>
      </div>
      <div class="pb-card-grid">${s.items.map(e => buildPlayerInstallCard(e)).join('')}</div>
    </div>
  `).join('');
}

function buildPlayerInstallCard(e) {
  const iconMap = { image:'🖼️', pdf:'📄', video:'🎬', doc:'📝', file:'📎' };
  const fileIcon = e.file_category ? (iconMap[e.file_category] || '📎') : '📢';
  const fileUrl = e.file_category ? `/api/playbook/file/${e.id}` : null;
  const canOpen = !!fileUrl;
  let thumbHtml = `<div class="pb-thumb-icon">${fileIcon}</div>`;
  if (e.file_category === 'image' && fileUrl) {
    thumbHtml = `<img src="${fileUrl}" alt="${e.title}" loading="lazy" onerror="this.style.display='none'">`;
  }
  const clickAttr = canOpen ? `onclick="openPlayerInstallViewer(${e.id})"` : '';
  return `
    <div class="pb-card ${e.pinned ? 'pinned' : ''}" id="inst-player-card-${e.id}">
      <div class="pb-card-thumb" ${clickAttr} style="${canOpen ? 'cursor:pointer;' : ''}">
        ${thumbHtml}
        ${e.pinned ? '<span class="pb-pin-badge">📌 Pinned</span>' : ''}
        ${canOpen ? '<div class="pb-thumb-overlay"></div>' : ''}
      </div>
      <div class="pb-card-body" ${clickAttr} style="${canOpen ? 'cursor:pointer;' : ''}">
        <div class="pb-card-title">${e.title}</div>
        <div class="pb-card-meta">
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

let _instPlayerViewStart = 0;
function openPlayerInstallViewer(id) {
  const e = playerInstallEntries.find(x => x.id === id);
  if (!e || !e.file_category) return;
  _instPlayerViewStart = Date.now();
  const fileUrl = `/api/playbook/file/${id}`;
  const dlUrl   = `/api/playbook/download/${id}`;
  let contentHtml = '';
  if (e.file_category === 'image') {
    contentHtml = `<img id="inst-p-img" src="${fileUrl}" alt="${e.title}" style="transform:scale(1);transition:transform 0.2s;transform-origin:top center;max-width:100%;height:auto;">`;
  } else if (e.file_category === 'pdf') {
    contentHtml = `<embed src="${fileUrl}#toolbar=1&navpanes=0&scrollbar=1" type="application/pdf" style="width:100%;min-height:calc(100vh - 80px);border:none;">`;
  } else if (e.file_category === 'video') {
    contentHtml = `<video controls autoplay style="max-width:100%;max-height:calc(100vh - 80px);border-radius:6px;"><source src="${fileUrl}" type="${e.file_type}">Your browser does not support video.</video>`;
  }
  const isImg = e.file_category === 'image';
  let _zoom = 1;
  const overlay = document.createElement('div');
  overlay.className = 'pb-viewer-overlay';
  overlay.id = 'inst-player-viewer';
  overlay.innerHTML = `
    <div class="pb-viewer-toolbar">
      <span class="pb-viewer-toolbar-title">${e.title}</span>
      ${isImg ? `<div class="pb-zoom-controls"><button class="pb-viewer-btn" id="ipv-out">−</button><span class="pb-zoom-level" id="ipv-lbl">100%</span><button class="pb-viewer-btn" id="ipv-in">+</button></div>` : ''}
      <a href="${dlUrl}" class="pb-viewer-btn" download>⬇️ Download</a>
      <button class="pb-viewer-btn close-btn" onclick="closePlayerInstallViewer(${id})">✕ Close</button>
    </div>
    <div class="pb-viewer-content">${contentHtml}</div>`;
  if (isImg) {
    overlay.querySelector('#ipv-in').onclick  = () => { _zoom = Math.min(4, _zoom+0.25); overlay.querySelector('#inst-p-img').style.transform=`scale(${_zoom})`; overlay.querySelector('#ipv-lbl').textContent=Math.round(_zoom*100)+'%'; };
    overlay.querySelector('#ipv-out').onclick = () => { _zoom = Math.max(0.25,_zoom-0.25); overlay.querySelector('#inst-p-img').style.transform=`scale(${_zoom})`; overlay.querySelector('#ipv-lbl').textContent=Math.round(_zoom*100)+'%'; };
  }
  document.body.appendChild(overlay);
  document.body.style.overflow = 'hidden';
  const esc = ev => { if (ev.key === 'Escape') { closePlayerInstallViewer(id); document.removeEventListener('keydown', esc); } };
  document.addEventListener('keydown', esc);
}

function closePlayerInstallViewer(id) {
  const v = document.getElementById('inst-player-viewer');
  if (v) v.remove();
  document.body.style.overflow = '';
  if (id && _instPlayerViewStart) {
    const dur = Math.round((Date.now() - _instPlayerViewStart) / 1000);
    if (dur > 2) Playbook.logView(id, dur).catch(() => {});
    _instPlayerViewStart = 0;
  }
}
```

- [ ] **Step 4: Update player `showPanel` to handle 'installs'**

Find the extended `showPanel` in player-dashboard.html (the one that handles 'playbook' and 'profile') and add:
```js
  if (name === 'installs' && !installsPlayerLoaded) loadPlayerInstalls();
```

- [ ] **Step 5: Update `renderPlayerPlaybook()` to exclude General**

In the existing `renderPlayerPlaybook()` function, change:
```js
  let list = pbPlayerEntries;
```
to:
```js
  let list = pbPlayerEntries.filter(e => (e.play_category || 'General') !== 'General');
```

Also update `loadPlayerPlaybook()` to exclude General:
```js
async function loadPlayerPlaybook() {
  pbPlayerLoaded = true;
  try {
    pbPlayerEntries = (await Playbook.getAll()).filter(e => (e.play_category || 'General') !== 'General');
    renderPlayerPlaybook();
  } catch (err) {
    document.getElementById('pb-player-list').innerHTML = `<div class="alert alert-error">${err.message}</div>`;
  }
}
```

Also remove the "General" filter chip from `pb-player-filters` HTML:
```html
<!-- Remove this line from pb-player-filters: -->
<div class="filter-chip" data-filter="General" data-filter-type="cat" onclick="filterPlayerPlaybook('General','cat',this)">📋 General</div>
```

---

## Task 5: Quiz Builder — Image Upload for All Question Types

**Files:**
- Modify: `frontend/coach-dashboard.html` (addQuestion JS + publishQuiz)
- Modify: `frontend/player-dashboard.html` (quiz question display)

The `reference_image` column already exists in `quiz_questions`. The `/api/assignments/ref-image` upload endpoint already exists. The `Assignments.uploadRefImage` and `Assignments.refImageUrl` API helpers already exist. We only need to add the upload UI to the builder and display it on the player side.

- [ ] **Step 1: Add image upload UI to `addQuestion()` for MC and FR question types**

In the existing `addQuestion()` function in coach-dashboard.html, find the `${id}-fr-row` section:

```js
    <div id="${id}-fr-row" style="display:none;...">
      <div style="font-size:12px;color:#a855f7;font-weight:700;margin-bottom:8px;">...Free Response Question</div>
      <p style="font-size:12px;...">Players will type a written answer. You will manually grade their responses.</p>
    </div>
```

Replace with a version that also includes the image upload row shared by ALL types. The cleanest approach: add a shared image-upload section outside the type-specific rows, always visible:

In `addQuestion()`, after the `${id}-dp-row` and `${id}-fr-row` divs and before the `<div style="margin-top:12px;display:flex;align-items:center;gap:10px;">` (the Points row), insert:

```js
    <div class="form-group" style="margin-top:14px;padding:12px;background:rgba(76,201,240,0.06);border:1px solid rgba(76,201,240,0.15);border-radius:8px;" id="${id}-img-row">
      <label class="form-label" style="font-size:11px;margin-bottom:8px;display:block;"><i class="fa-solid fa-image" style="color:var(--accent-blue);"></i> Question Image <span style="color:var(--text-muted);font-weight:400;">(optional — shown above the question)</span></label>
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
        <input type="file" id="${id}-qimg-input" accept="image/*" style="display:none;" onchange="uploadQImg('${id}',this)">
        <button class="btn btn-secondary btn-sm" type="button" onclick="document.getElementById('${id}-qimg-input').click()"><i class="fa-solid fa-paperclip"></i> Attach Image</button>
        <span id="${id}-qimg-status" style="font-size:12px;color:var(--text-muted);">No image</span>
        <button id="${id}-qimg-clear" class="btn btn-sm" type="button" style="display:none;color:var(--accent);border:1px solid rgba(230,57,70,0.3);background:none;font-size:11px;" onclick="clearQImg('${id}')">Remove</button>
        <input type="hidden" id="${id}-qimg-stored" value="">
      </div>
      <img id="${id}-qimg-preview" style="display:none;margin-top:10px;max-height:150px;max-width:100%;object-fit:contain;border-radius:6px;border:1px solid var(--border);" alt="Preview">
    </div>
```

Note: This image-upload row appears for ALL question types (MC, FR, draw_play). For draw_play, the existing `${id}-refimg-*` fields handle the reference image displayed above the draw canvas. Keep the existing draw_play reference image field for draw_play. The new `${id}-qimg-*` fields provide image upload for MC and FR (draw_play can use either or both — simpler to add qimg to all and let coach decide).

- [ ] **Step 2: Add `uploadQImg()` and `clearQImg()` helper functions**

Add after the existing `uploadRefImg()` function:
```js
async function uploadQImg(id, input) {
  const file = input.files[0];
  if (!file) return;
  const statusEl = document.getElementById(`${id}-qimg-status`);
  const preview  = document.getElementById(`${id}-qimg-preview`);
  const clearBtn = document.getElementById(`${id}-qimg-clear`);
  statusEl.textContent = 'Uploading...';
  try {
    const fd = new FormData();
    fd.append('image', file);
    const res = await Assignments.uploadRefImage(fd);
    document.getElementById(`${id}-qimg-stored`).value = res.stored_name;
    statusEl.textContent = file.name;
    preview.src = Assignments.refImageUrl(res.stored_name);
    preview.style.display = 'block';
    if (clearBtn) clearBtn.style.display = 'inline-flex';
  } catch (err) {
    statusEl.textContent = '✖ Upload failed';
    input.value = '';
  }
}

function clearQImg(id) {
  document.getElementById(`${id}-qimg-stored`).value = '';
  document.getElementById(`${id}-qimg-status`).textContent = 'No image';
  document.getElementById(`${id}-qimg-preview`).style.display = 'none';
  document.getElementById(`${id}-qimg-preview`).src = '';
  document.getElementById(`${id}-qimg-input`).value = '';
  const clearBtn = document.getElementById(`${id}-qimg-clear`);
  if (clearBtn) clearBtn.style.display = 'none';
}
```

- [ ] **Step 3: Update `publishQuiz()` to include `question_image` for ALL question types**

Find `publishQuiz()` in coach-dashboard.html. Locate the part where questions are collected (likely a `document.querySelectorAll('.question-builder')` loop). Find where `reference_image` is set (currently only for draw_play via `${id}-refimg-stored`).

In the question-collection loop, add collection of the shared image field. The question object should include:
```js
reference_image: (questionEl.querySelector(`[id$="-qimg-stored"]`)?.value || '') ||
                 (questionEl.querySelector(`[id$="-refimg-stored"]`)?.value || '') || null,
```

This picks up the new shared image field first, falling back to the existing draw_play reference image field.

Read the actual `publishQuiz()` code first to find the exact location. Look for where `q.reference_image` or `refimg` is collected.

- [ ] **Step 4: Display question image on player quiz side**

In player-dashboard.html, find the function that renders quiz questions (search for `buildQuizQuestion` or `renderQuestion` or the place where question HTML is built for the player to answer).

Search for `q.question` or `reference_image` in the player dashboard script. Find the question card HTML template. Add image display before the question text:

```js
// Before the question text element, add:
${q.reference_image ? `<img src="${Assignments.refImageUrl(q.reference_image)}" alt="Question image" style="width:100%;max-height:280px;object-fit:contain;border-radius:8px;border:1px solid var(--border);margin-bottom:14px;background:var(--bg-secondary);">` : ''}
```

This should be added to ALL question types (MC, FR, draw_play), since any question can now have a reference image.

---

## Task 6: Final Verification

- [ ] **Step 1: Restart server**
```bash
pkill -f "node.*server.js" 2>/dev/null; sleep 1; cd /Users/zacharyochoa/PlayIQ/backend && node server.js &
sleep 2; curl -s http://localhost:3001/api/playbook -H "Authorization: Bearer bad" | head -c 40
```
Expected: `{"error":"Invalid token"}`

- [ ] **Step 2: Manual browser checklist**

**Navigation:**
- [ ] Coach top nav "Home" → opens Home Feed (not last-saved panel)
- [ ] Coach sidebar has NO "Home Feed" button
- [ ] Coach top nav "Playbooks" → opens Playbooks panel (only non-General plays)
- [ ] Coach top nav "Installs" → opens Installs panel (only General category)
- [ ] Refresh on Installs → stays on Installs (localStorage)
- [ ] Refresh on Playbooks → stays on Playbooks

**Player:**
- [ ] "My Profile" is first item in left sidebar
- [ ] Clicking "Installs" in sidebar shows install materials
- [ ] Clicking "Playbooks" shows only categorized plays (Run, Pass, 7v7, Game Plans)
- [ ] Refresh on Profile → stays on Profile

**Installs panel (coach):**
- [ ] Upload form posts with General category
- [ ] Pin/unpin works
- [ ] Delete works
- [ ] Search works
- [ ] Full-screen viewer opens on click
- [ ] Zoom works for images

**Playbooks panel (coach):**
- [ ] No General/Installs category in upload form
- [ ] No General category filter chip shown
- [ ] No General entries shown in card grid

**Quiz image upload:**
- [ ] Adding a question in quiz builder shows "Question Image" section below question
- [ ] Attaching an image uploads it and shows preview
- [ ] After publishing quiz, player sees image above question text for that question
- [ ] Works for multiple_choice and free_response question types

---

## Notes

- The `installs` nav interceptor in the existing coach-dashboard boot code already handles `?panel=installs` since it generically reads `targetUrl.searchParams.get('panel')` — no change needed there.
- The player's `showPanel` currently handles 'playbook', 'assignments', 'progress', 'profile'. It already calls `localStorage.setItem(PLAYER_PANEL_KEY, name)`. Adding 'installs' just needs the `loadPlayerInstalls()` call added.
- `pbAllEntries` and `pbPlayerEntries` are now exclusively non-General entries. If a coach uploads via the Playbooks form (now missing General), all new entries go to play categories. Existing General entries only appear in Installs panels.
- For the quiz image: the existing `reference_image` column is NULL for old questions — the `${q.reference_image ? ... : ''}` guard handles that safely.
