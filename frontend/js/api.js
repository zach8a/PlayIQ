// ── Auth helpers ─────────────────────────────────────────────────
const API_BASE = '/api';

// Upload a File directly to Firebase Storage from the browser.
// Returns { file_url, file_name, file_type, file_size, file_category, storage_path }
async function _uploadFileToStorage(file, folder) {
  // Firebase Storage requires an authenticated Firebase user.
  // Since login now uses local JWT, sign in anonymously if not already signed in.
  if (!firebase.auth().currentUser) {
    await firebase.auth().signInAnonymously();
  }
  const safe = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const storagePath = `${folder}/${Date.now()}-${safe}`;
  const ref = firebase.storage().ref(storagePath);
  await ref.put(file, { contentType: file.type });
  const file_url = await ref.getDownloadURL();
  const mime = file.type;
  let file_category = 'file';
  if (mime.startsWith('image/')) file_category = 'image';
  else if (mime === 'application/pdf') file_category = 'pdf';
  else if (mime.startsWith('video/')) file_category = 'video';
  else if (mime.includes('word') || mime.includes('presentation') || mime.includes('powerpoint')) file_category = 'doc';
  return { file_url, file_name: file.name, file_type: mime, file_size: file.size, file_category, storage_path: storagePath };
}

// User profile (non-sensitive; token comes from Firebase Auth)
const getUser   = () => { try { const u = localStorage.getItem('playiq_user'); return u ? JSON.parse(u) : null; } catch(e) { localStorage.removeItem('playiq_user'); return null; } };
const _setUser  = (user) => localStorage.setItem('playiq_user', JSON.stringify(user));
const clearAuth = () => { localStorage.removeItem('playiq_user'); localStorage.removeItem('playiq_token'); };

// One-time migration: clear any session that has a user but no token (old Firebase-based auth)
if (localStorage.getItem('playiq_user') && !localStorage.getItem('playiq_token')) {
  clearAuth();
}

// Returns the locally stored JWT for API calls.
// Firebase Auth is only used separately for file storage operations.
function _getIdToken() {
  return Promise.resolve(localStorage.getItem('playiq_token'));
}

// Synchronous check using cached user profile. Firebase Auth token refresh
// is handled lazily via _getIdToken() on each API call.
function requireAuth() {
  if (!getUser() || !localStorage.getItem('playiq_token')) {
    clearAuth();
    window.location.href = '/index.html';
    return false;
  }
  return true;
}
function requireCoach() {
  if (!requireAuth()) return false;
  if (getUser().role !== 'coach') { window.location.href = '/player-dashboard.html'; return false; }
  return true;
}
function requirePlayer() {
  if (!requireAuth()) return false;
  if (getUser().role !== 'player') { window.location.href = '/coach-dashboard.html'; return false; }
  return true;
}

async function apiFetch(path, options = {}) {
  const token = await _getIdToken();
  const controller = new AbortController();
  const tid = setTimeout(() => controller.abort(), 8000);
  let res;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      ...options,
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(options.headers || {}) },
    });
  } catch (err) {
    clearTimeout(tid);
    throw new Error(err.name === 'AbortError' ? `Request timed out (${path})` : err.message);
  }
  clearTimeout(tid);
  if (res.status === 401) { clearAuth(); window.location.href = '/index.html'; return null; }
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

// ── API namespaces ────────────────────────────────────────────────
const Auth = {
  async login(username, password) {
    const res = await fetch(`${API_BASE}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: username.trim(), password }),
    });
    if (!res.ok) {
      const data = await res.json();
      throw new Error(data.error || 'Invalid username or password');
    }
    const { token, user } = await res.json();
    localStorage.setItem('playiq_token', token);
    _setUser(user);
    return { user };
  },

  async register(username, password, role, options = {}) {
    const body = { username, password, role };
    if (options.coach_code) body.coach_code = options.coach_code;
    if (options.position) body.position = options.position;
    if (options.jersey_number) body.jersey_number = options.jersey_number;
    const res = await fetch(`${API_BASE}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Registration failed');
    localStorage.setItem('playiq_token', data.token);
    localStorage.setItem('playiq_user', JSON.stringify(data.user));
    return data.user;
  },

  async validateCode(code) {
    const res = await fetch(`${API_BASE}/auth/validate-code/${encodeURIComponent(code)}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Invalid code');
    return data;
  },

  async getTeamCode() {
    return apiFetch('/auth/me/team-code');
  },

  logout() {
    clearAuth();
    window.location.href = '/index.html';
  },

  getUser,
};

const Plays = {
  getAll(category = 'all') { return apiFetch(`/plays${category !== 'all' ? `?category=${category}` : ''}`); },
  getById(id) { return apiFetch(`/plays/${id}`); },
};

const Quiz = {
  getQuestions(category = 'all', limit = 10) { return apiFetch(`/quiz/questions?category=${category}&limit=${limit}`); },
  submit(answers, category) { return apiFetch('/quiz/submit', { method: 'POST', body: JSON.stringify({ answers, category }) }); },
  getHistory() { return apiFetch('/quiz/history'); },
  getStats() { return apiFetch('/quiz/stats'); },
  getCategories() { return apiFetch('/quiz/categories'); },
};

const Posts = {
  getAll() { return apiFetch('/posts'); },
  async create(data) {
    const token = await _getIdToken();
    const isForm = data instanceof FormData;
    const controller = new AbortController();
    const tid = setTimeout(() => controller.abort(), 30000);
    let res;
    try {
      res = await fetch(`${API_BASE}/posts`, {
        method: 'POST',
        signal: controller.signal,
        headers: isForm
          ? (token ? { Authorization: `Bearer ${token}` } : {})
          : { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: isForm ? data : JSON.stringify(data),
      });
    } catch (err) {
      clearTimeout(tid);
      throw new Error(err.name === 'AbortError' ? 'Upload timed out' : err.message);
    }
    clearTimeout(tid);
    if (res.status === 401) { clearAuth(); window.location.href = '/index.html'; return null; }
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || 'Request failed');
    return json;
  },
  delete(id) { return apiFetch(`/posts/${id}`, { method: 'DELETE' }); },
  update(id, data) { return apiFetch(`/posts/${id}`, { method: 'PATCH', body: JSON.stringify(data) }); },
  togglePin(id) { return apiFetch(`/posts/${id}/pin`, { method: 'PATCH' }); },
  toggleLike(id) { return apiFetch(`/posts/${id}/like`, { method: 'POST' }); },
  getLikes(id) { return apiFetch(`/posts/${id}/likes`); },
  fileUrl(id) { return `${API_BASE}/posts/file/${id}`; },
};

const Assignments = {
  getQuizzes() { return apiFetch('/assignments/quizzes'); },
  getQuiz(id) { return apiFetch(`/assignments/quizzes/${id}`); },
  createQuiz(data) { return apiFetch('/assignments/quizzes', { method: 'POST', body: JSON.stringify(data) }); },
  deleteQuiz(id) { return apiFetch(`/assignments/quizzes/${id}`, { method: 'DELETE' }); },
  submitQuiz(id, answers) { return apiFetch(`/assignments/quizzes/${id}/submit`, { method: 'POST', body: JSON.stringify({ answers }) }); },
  getSubmissions() { return apiFetch('/assignments/submissions'); },
  getProgress(quizId) { return apiFetch(`/assignments/progress/${quizId}`); },
  getDrawings(quizId) { return apiFetch(`/assignments/drawings/${quizId}`); },
  gradeDrawing(answerId, isCorrect, notes) {
    return apiFetch('/assignments/grade-drawing', { method: 'PATCH', body: JSON.stringify({ submission_answer_id: answerId, is_correct: isCorrect, notes }) });
  },
  getPlayers() { return apiFetch('/assignments/players'); },
  getUnderstanding() { return apiFetch('/assignments/understanding'); },
  getNeedsHelp() { return apiFetch('/assignments/needs-help'); },
  getUngradedCount() { return apiFetch('/assignments/ungraded-count'); },
  getProfile(playerId) { return apiFetch(`/assignments/profile/${playerId}`); },
  updateProfile(playerId, data) { return apiFetch(`/assignments/profile/${playerId}`, { method: 'PATCH', body: JSON.stringify(data) }); },
  getSubmissionDetail(id) { return apiFetch(`/assignments/submission-detail/${id}`); },
  async uploadRefImage(formData) {
    const token = await _getIdToken();
    const res = await fetch(`${API_BASE}/assignments/ref-image`, {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body: formData,
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Upload failed');
    return data;
  },
  refImageUrl(ref) {
    if (!ref) return '';
    // If already a full URL (e.g. Firebase Storage), use directly — no auth needed
    if (ref.startsWith('http')) return ref;
    // Legacy: stored_name — redirect through our API which resolves to Firebase Storage
    return `${API_BASE}/assignments/ref-image/${ref}`;
  },
};

const Playbook = {
  getAll() { return apiFetch('/playbook'); },
  delete(id) { return apiFetch(`/playbook/${id}`, { method: 'DELETE' }); },
  togglePin(id) { return apiFetch(`/playbook/${id}/pin`, { method: 'PATCH' }); },
  fileUrl(id) { return `${API_BASE}/playbook/file/${id}`; },
  downloadUrl(id) { return `${API_BASE}/playbook/download/${id}`; },
  logView(playbookId, duration) { return apiFetch('/playbook/views', { method: 'POST', body: JSON.stringify({ playbook_id: playbookId, duration_seconds: duration }) }); },
  async upload(formData) {
    const token = await _getIdToken();
    const controller = new AbortController();
    const tid = setTimeout(() => controller.abort(), 60000);
    let res;
    try {
      res = await fetch(`${API_BASE}/playbook`, {
        method: 'POST',
        signal: controller.signal,
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: formData,
      });
    } catch (err) {
      clearTimeout(tid);
      throw new Error(err.name === 'AbortError' ? 'Upload timed out' : err.message);
    }
    clearTimeout(tid);
    if (res.status === 401) { clearAuth(); window.location.href = '/index.html'; return null; }
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Upload failed');
    return data;
  },
};

const Scouting = {
  getAll() { return apiFetch('/scouting'); },
  get(id) { return apiFetch(`/scouting/${id}`); },
  create(data) { return apiFetch('/scouting', { method: 'POST', body: JSON.stringify(data) }); },
  update(id, data) { return apiFetch(`/scouting/${id}`, { method: 'PATCH', body: JSON.stringify(data) }); },
  delete(id) { return apiFetch(`/scouting/${id}`, { method: 'DELETE' }); },
};

const Leaderboard = {
  get(category = 'all') { return apiFetch(`/leaderboard?category=${category}`); },
  getCoachData() { return apiFetch('/leaderboard/coach'); },
};

const Flashcards = {
  getSets()           { return apiFetch('/flashcards/sets'); },
  getCards(setId)     { return apiFetch(`/flashcards/sets/${setId}/cards`); },
  createSet(data)     { return apiFetch('/flashcards/sets', { method: 'POST', body: JSON.stringify(data) }); },
  deleteSet(id)       { return apiFetch(`/flashcards/sets/${id}`, { method: 'DELETE' }); },
};

const Notifications = {
  get() { return apiFetch('/notifications'); },
  markReadAll() { return apiFetch('/notifications/read-all', { method: 'PATCH' }); },
  markReadType(type) { return apiFetch(`/notifications/read-type/${type}`, { method: 'PATCH' }); },
  markReadQuiz(quizId) { return apiFetch(`/notifications/read-quiz/${quizId}`, { method: 'PATCH' }); },
  markReadItem(id) { return apiFetch(`/notifications/${id}/read`, { method: 'PATCH' }); },
};

// ── Navigation ───────────────────────────────────────────────────
function setupNav(activePage) {
  const user = getUser();
  if (!user) return;
  const nav = document.getElementById('nav');
  if (!nav) return;
  const isCoach = user.role === 'coach';

  const links = isCoach
    ? [
        ['coach-dashboard.html?panel=feed',        'fa-house',              'Home',         null],
        ['coach-dashboard.html?panel=playbook',     'fa-book',               'Playbooks',    null],
        ['coach-dashboard.html?panel=installs',     'fa-screwdriver-wrench', 'Installs',     null],
        ['coach-dashboard.html?panel=scouting',     'fa-binoculars',         'Scouting',     null],
        ['coach-dashboard.html?panel=quiz-builder', 'fa-pen-to-square',      'Quiz Builder', null],
        ['coach-dashboard.html?panel=whiteboard',  'fa-diagram-project',    'Play Designer',   null],
        ['coach-dashboard.html?panel=study',       'fa-graduation-cap',     'Study',         null],
      ]
    : [
        ['player-dashboard.html?panel=feed',        'fa-house',              'Home',         null],
        ['player-dashboard.html?panel=playbook',    'fa-book',               'Playbooks',    null],
        ['player-dashboard.html?panel=whiteboard',  'fa-diagram-project',    'Play Designer',   null],
        ['player-dashboard.html?panel=study',       'fa-graduation-cap',     'Study',         null],
        ['leaderboard.html',                        'fa-trophy',             'Leaderboard',  null],
      ];

  nav.innerHTML = `
    <a href="/${isCoach ? 'coach-dashboard' : 'player-dashboard'}.html" class="nav-logo">
      <i class="fa-solid fa-football logo-icon"></i>
      <span class="logo-text">PlayRecall</span>
      <span class="logo-sub">Football Intelligence</span>
    </a>
    <ul class="nav-links">
      ${links.map(([href, icon, label, badgeId]) => `<li><a href="/${href}" class="${activePage === href ? 'active' : ''}"><i class="fa-solid ${icon}"></i><span>${label}</span>${badgeId ? `<span class="notif-badge" id="${badgeId}"></span>` : ''}</a></li>`).join('')}
    </ul>
    <div class="nav-user">
      <div class="nav-avatar" style="background:${isCoach ? '#16a34a' : '#15803d'}">${user.username[0].toUpperCase()}</div>
      <div><div style="font-size:13px;font-weight:600;color:var(--text)">${user.username}</div><div style="font-size:11px;color:var(--text-muted)">${user.role}</div></div>
      <button class="btn-logout" onclick="Auth.logout()">Sign Out</button>
    </div>
  `;
}

// ── Button feedback helper ────────────────────────────────────────
// Usage: btnState(el, 'loading' | 'success' | 'error' | 'reset', label?)
//   loading → spinner + label, disabled
//   success → green ✔ label, disabled, auto-resets after 2.5s
//   error   → red shake + label, re-enables after 2s
//   reset   → restore original label, re-enable
function btnState(btn, state, label) {
  if (typeof btn === 'string') btn = document.getElementById(btn);
  if (!btn) return;

  // Store original text on first call
  if (!btn._origText) btn._origText = btn.innerHTML;

  // Clear all state classes
  btn.classList.remove('btn-loading', 'btn-success', 'btn-error');
  clearTimeout(btn._stateTimer);

  if (state === 'loading') {
    btn.innerHTML = `<span class="btn-spinner"></span>${label || 'Submitting...'}`;
    btn.classList.add('btn-loading');
    btn.disabled = true;

  } else if (state === 'success') {
    btn.innerHTML = `<i class="fa-solid fa-check"></i> ${label || 'Saved!'}`;
    btn.classList.add('btn-success');
    btn.disabled = true;
    btn._stateTimer = setTimeout(() => btnState(btn, 'reset'), 2500);

  } else if (state === 'error') {
    btn.innerHTML = `<i class="fa-solid fa-xmark"></i> ${label || 'Error — try again'}`;
    btn.classList.add('btn-error');
    btn.disabled = false;
    btn._stateTimer = setTimeout(() => btnState(btn, 'reset'), 2000);

  } else { // 'reset'
    btn.innerHTML = btn._origText;
    btn.disabled = false;
  }
}

// ── UI helpers ───────────────────────────────────────────────────
// ── Skeleton loading helper ───────────────────────────────────────
// variant: 'card' | 'feed' | 'list' | 'table'
function skeletonCards(count = 3, variant = 'card') {
  const arr = Array.from({ length: count });

  if (variant === 'feed') {
    return `<div class="post-list" style="pointer-events:none">` + arr.map(() => `
      <div class="skel-post">
        <div class="skel-row">
          <div class="skel skel-avatar"></div>
          <div style="flex:1;display:flex;flex-direction:column;gap:6px">
            <div class="skel skel-line" style="width:42%"></div>
            <div class="skel skel-line" style="width:26%;height:10px"></div>
          </div>
        </div>
        <div class="skel skel-title" style="width:68%;margin-bottom:2px"></div>
        <div class="skel skel-line" style="width:90%;margin-bottom:4px"></div>
        <div class="skel skel-line" style="width:80%"></div>
      </div>`).join('') + `</div>`;
  }

  if (variant === 'list') {
    return `<div class="assignment-list" style="pointer-events:none">` + arr.map(() => `
      <div class="skel-list-item">
        <div class="skel skel-icon"></div>
        <div class="skel-list-item-body">
          <div class="skel skel-line" style="width:55%"></div>
          <div class="skel skel-line" style="width:35%;height:10px"></div>
        </div>
        <div class="skel skel-line" style="width:52px;flex-shrink:0"></div>
      </div>`).join('') + `</div>`;
  }

  if (variant === 'table') {
    return arr.map(() => `
      <tr><td colspan="10" style="padding:6px 14px">
        <div class="skel skel-table-row"></div>
      </td></tr>`).join('');
  }

  // Default: card grid (playbook / install / scouting)
  return `<div class="pb-card-grid" style="pointer-events:none">` + arr.map(() => `
    <div class="skel-card">
      <div class="skel skel-thumb"></div>
      <div class="skel-card-body">
        <div class="skel skel-title" style="width:62%"></div>
        <div class="skel skel-line" style="width:80%;height:11px"></div>
        <div class="skel skel-line" style="width:45%;height:11px"></div>
      </div>
    </div>`).join('') + `</div>`;
}

// ── Toast notification ────────────────────────────────────────────
function showToast(message, type = 'success') {
  let container = document.getElementById('toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toast-container';
    document.body.appendChild(container);
  }
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  const icon = type === 'success' ? 'fa-circle-check' : type === 'error' ? 'fa-circle-xmark' : 'fa-circle-info';
  toast.innerHTML = `<i class="fa-solid ${icon}"></i> ${message}`;
  container.appendChild(toast);
  requestAnimationFrame(() => { requestAnimationFrame(() => toast.classList.add('toast-show')); });
  setTimeout(() => {
    toast.classList.remove('toast-show');
    toast.classList.add('toast-hide');
    setTimeout(() => toast.remove(), 300);
  }, 2500);
}

// ── UI helpers ───────────────────────────────────────────────────
function showAlert(container, message, type = 'error') {
  if (typeof container === 'string') container = document.getElementById(container);
  if (!container) return;
  container.innerHTML = `<div class="alert alert-${type}">${message}</div>`;
  if (type !== 'error') setTimeout(() => { container.innerHTML = ''; }, 4000);
}

function getGradeClass(grade) { return `grade-${grade.toLowerCase()}`; }

function formatDate(dateStr) {
  if (!dateStr) return '—';
  return new Date(dateStr).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function formatDateTime(dateStr) {
  if (!dateStr) return '—';
  return new Date(dateStr).toLocaleDateString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function formatScore(score) {
  const s = Math.round(score);
  if (s >= 90) return `<span class="grade-a">${s}%</span>`;
  if (s >= 80) return `<span class="grade-b">${s}%</span>`;
  if (s >= 70) return `<span class="grade-c">${s}%</span>`;
  if (s >= 60) return `<span class="grade-d">${s}%</span>`;
  return `<span class="grade-f">${s}%</span>`;
}


function getGrade(pct) {
  if (pct >= 90) return 'A'; if (pct >= 80) return 'B';
  if (pct >= 70) return 'C'; if (pct >= 60) return 'D'; return 'F';
}

function isDueSoon(dateStr) {
  if (!dateStr) return false;
  return new Date(dateStr) - Date.now() < 3 * 86400000;
}

function isPastDue(dateStr) {
  if (!dateStr) return false;
  return new Date(dateStr) < Date.now();
}

function dueBadge(dateStr, submitted) {
  if (submitted) return '<span class="badge badge-done">✓ Done</span>';
  if (!dateStr) return '';
  if (isPastDue(dateStr)) return `<span class="badge badge-overdue">Overdue · ${formatDate(dateStr)}</span>`;
  if (isDueSoon(dateStr)) return `<span class="badge badge-soon">Due Soon · ${formatDate(dateStr)}</span>`;
  return `<span class="badge badge-pending">Due ${formatDate(dateStr)}</span>`;
}

// ── Engagement config & tracker ───────────────────────────────────
const Config = {
  getEngagementGoal()           { return apiFetch('/config/engagement-goal'); },
  setEngagementGoal(type, mins) { return apiFetch('/config/engagement-goal', { method: 'POST', body: JSON.stringify({ type, minutes: mins }) }); },
  logEngagement(section, secs)  { return apiFetch('/engagement/log', { method: 'POST', body: JSON.stringify({ section, seconds: secs }) }); },
  getEngagementSummary()        { return apiFetch('/engagement/summary'); },
  getEngagementStreaks()         { return apiFetch('/engagement/streaks'); },
  getAllEngagement()             { return apiFetch('/engagement/all'); },
};

class EngagementTracker {
  constructor() {
    this._section    = null;
    this._active     = false;
    this._start      = null;   // ms timestamp of current active segment start
    this._accMs      = 0;      // accumulated ms (not yet synced) from paused segments
    this._idleTimer  = null;
    this._syncTimer  = null;
    this.IDLE_MS     = 60000;  // pause after 60s inactivity
    this.SYNC_MS     = 30000;  // sync to backend every 30s

    const onActivity = () => this._onActivity();
    ['mousemove', 'click', 'scroll', 'keydown', 'touchstart'].forEach(e =>
      document.addEventListener(e, onActivity, { passive: true })
    );
    window.addEventListener('beforeunload', () => this._syncNow());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this._pause();
      else if (this._section) this._resume();
    });
  }

  startSection(section) {
    if (this._section && this._section !== section) this._flushSection();
    this._section = section;
    this._accMs = 0;
    this._resume();
    clearInterval(this._syncTimer);
    this._syncTimer = setInterval(() => this._syncNow(), this.SYNC_MS);
  }

  stopSection() {
    const p = this._flushSection();
    clearInterval(this._syncTimer);
    this._section = null;
    return p; // promise — resolves after backend log completes
  }

  /** Current session minutes (for live display) */
  getMinutes() {
    let ms = this._accMs;
    if (this._active && this._start) ms += Date.now() - this._start;
    return Math.round((ms / 60000) * 10) / 10;
  }

  _resume() {
    if (!this._section || this._active) return;
    this._active = true;
    this._start  = Date.now();
    this._resetIdle();
  }

  _pause() {
    if (!this._active) return;
    this._accMs += Date.now() - this._start;
    this._active = false;
    this._start  = null;
    clearTimeout(this._idleTimer);
  }

  _onActivity() {
    if (!this._active && this._section) this._resume();
    this._resetIdle();
  }

  _resetIdle() {
    clearTimeout(this._idleTimer);
    if (!this._section) return;
    this._idleTimer = setTimeout(() => this._pause(), this.IDLE_MS);
  }

  _getSeconds() {
    let ms = this._accMs;
    if (this._active && this._start) ms += Date.now() - this._start;
    return Math.min(Math.round(ms / 1000), 3600);
  }

  _flushSection() {
    this._pause();
    return this._syncNow();
  }

  _syncNow() {
    if (!this._section) return Promise.resolve();
    const secs = this._getSeconds();
    if (secs < 5) return Promise.resolve(); // skip trivial amounts
    // Reset accumulator before the async call so a parallel sync doesn't double-count
    this._accMs = 0;
    if (this._active) this._start = Date.now();
    return Config.logEngagement(this._section, secs).catch(() => {});
  }
}

// Singleton — only meaningful on player pages; coaches don't track engagement
const engagementTracker = new EngagementTracker();

// Hydrate all post-file images in a container with auth-fetched blob URLs
async function hydratePostImages(container) {
  const imgs = (container || document).querySelectorAll('img[src*="/api/posts/file/"]');
  const token = await _getIdToken();
  await Promise.all([...imgs].map(async img => {
    const original = img.src;
    try {
      const res = await fetch(original, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
      if (!res.ok) return;
      img.src = URL.createObjectURL(await res.blob());
    } catch(e) {}
  }));
}

// ── Premium Flashcard Viewer ──────────────────────────────────────
// isPlayer=true adds "Got It" / "Need Work" controls + completion screen
function openFlashcardViewer(cards, title, isPlayer) {
  const existing = document.getElementById('fc-premium-overlay');
  if (existing) existing.remove();

  let idx = 0, flipped = false;
  const gotIt = new Set(), needWork = new Set();

  const ov = document.createElement('div');
  ov.id = 'fc-premium-overlay';

  ov.innerHTML = `<style>
#fc-premium-overlay{position:fixed;inset:0;background:#0c0c0c;z-index:3000;display:flex;flex-direction:column;align-items:center;font-family:'DM Sans',system-ui,sans-serif;-webkit-user-select:none;user-select:none;overflow:hidden;}
#fcv-topbar{width:100%;max-width:960px;display:flex;align-items:center;padding:16px 20px;gap:12px;flex-shrink:0;position:relative;}
#fcv-close{width:38px;height:38px;border-radius:50%;background:rgba(255,255,255,0.1);border:none;color:#fff;font-size:18px;cursor:pointer;display:flex;align-items:center;justify-content:center;flex-shrink:0;transition:background .15s;}
#fcv-close:hover{background:rgba(255,255,255,0.2);}
#fcv-title-center{position:absolute;left:50%;transform:translateX(-50%);color:#fff;font-size:15px;font-weight:700;max-width:55%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
#fcv-counter{margin-left:auto;color:rgba(255,255,255,0.45);font-size:13px;font-weight:600;min-width:52px;text-align:right;}
#fcv-track{width:100%;height:2px;background:rgba(255,255,255,0.08);flex-shrink:0;}
#fcv-fill{height:100%;background:#16a34a;transition:width .35s ease;border-radius:0 2px 2px 0;}
#fcv-stage{flex:1;display:flex;align-items:center;justify-content:center;gap:14px;width:100%;padding:16px 12px;min-height:0;}
.fcv-arrow{width:44px;height:44px;border-radius:50%;background:rgba(255,255,255,0.09);border:none;color:rgba(255,255,255,0.8);font-size:24px;cursor:pointer;display:flex;align-items:center;justify-content:center;flex-shrink:0;transition:background .15s,opacity .2s;line-height:1;}
.fcv-arrow:hover:not(:disabled){background:rgba(255,255,255,0.18);}
.fcv-arrow:disabled{opacity:.2;cursor:default;}
#fcv-card-wrap{perspective:1400px;width:min(900px,calc(100vw - 60px));height:min(600px,72vh);min-height:340px;cursor:pointer;flex-shrink:0;}
#fcv-card-inner{position:relative;width:100%;height:100%;transform-style:preserve-3d;transition:transform .28s cubic-bezier(.35,.1,.25,1);border-radius:24px;}
#fcv-card-wrap.fcv-flipped #fcv-card-inner{transform:rotateY(180deg);}
.fcv-face{position:absolute;inset:0;backface-visibility:hidden;-webkit-backface-visibility:hidden;border-radius:24px;overflow:hidden;}
#fcv-front{background:#fff;box-shadow:0 24px 60px rgba(0,0,0,0.55),0 4px 12px rgba(0,0,0,0.3);display:flex;align-items:center;justify-content:center;}
#fcv-back{background:#141420;border:1px solid rgba(255,255,255,0.07);box-shadow:0 24px 60px rgba(0,0,0,0.55);transform:rotateY(180deg);display:flex;flex-direction:column;align-items:center;justify-content:center;padding:32px;text-align:center;}
#fcv-hint{color:rgba(255,255,255,0.28);font-size:11px;letter-spacing:.06em;flex-shrink:0;margin-top:-4px;padding-bottom:6px;text-transform:uppercase;}
#fcv-controls{display:flex;gap:12px;padding:12px 24px 32px;width:100%;max-width:480px;flex-shrink:0;}
.fcv-btn-need{flex:1;padding:15px 20px;border-radius:100px;background:rgba(255,255,255,0.09);border:1px solid rgba(255,255,255,0.13);color:rgba(255,255,255,0.85);font-size:14px;font-weight:600;cursor:pointer;transition:background .15s,transform .1s;font-family:inherit;box-shadow:0 2px 8px rgba(0,0,0,0.25);}
.fcv-btn-need:hover{background:rgba(255,255,255,0.15);}
.fcv-btn-need:active{transform:scale(0.97);}
.fcv-btn-got{flex:1;padding:15px 20px;border-radius:100px;background:#16a34a;border:none;color:#fff;font-size:14px;font-weight:700;cursor:pointer;transition:background .15s,transform .1s;font-family:inherit;box-shadow:0 4px 16px rgba(22,163,74,0.35);}
.fcv-btn-got:hover{background:#15803d;}
.fcv-btn-got:active{transform:scale(0.97);}
@keyframes fcvSlideIn{from{opacity:0;transform:translateX(var(--fcv-from,50px)) scale(0.95);}to{opacity:1;transform:translateX(0) scale(1);}}
.fcv-anim-in{animation:fcvSlideIn .22s ease forwards;}
</style>
<div id="fcv-topbar">
  <button id="fcv-close">✕</button>
  <div id="fcv-title-center">${title}</div>
  <div id="fcv-counter"></div>
</div>
<div id="fcv-track"><div id="fcv-fill"></div></div>
<div id="fcv-stage">
  <button class="fcv-arrow" id="fcv-prev">‹</button>
  <div id="fcv-card-wrap">
    <div id="fcv-card-inner">
      <div class="fcv-face" id="fcv-front"></div>
      <div class="fcv-face" id="fcv-back"></div>
    </div>
  </div>
  <button class="fcv-arrow" id="fcv-next">›</button>
</div>
<div id="fcv-hint">Tap to flip</div>
${isPlayer ? '<div id="fcv-controls"><button class="fcv-btn-need" id="fcv-need">Need Work</button><button class="fcv-btn-got" id="fcv-got">Got It ✓</button></div>' : ''}`;

  document.body.appendChild(ov);

  function refreshCard() {
    const c = cards[idx];
    document.getElementById('fcv-front').innerHTML = c.front_image_url
      ? `<img src="${c.front_image_url}" style="width:100%;height:100%;object-fit:contain;border-radius:24px;" onerror="this.style.display='none'">`
      : `<div style="padding:32px;text-align:center;"><div style="font-size:52px;margin-bottom:16px;">🃏</div><div style="font-size:20px;font-weight:700;color:#111;line-height:1.3;">${c.front_label || c.back_text}</div></div>`;
    document.getElementById('fcv-back').innerHTML = c.back_image_url
      ? `<img src="${c.back_image_url}" style="width:100%;height:100%;object-fit:contain;border-radius:24px;" onerror="this.style.display='none'">`
      : `<div style="font-size:10px;font-weight:800;text-transform:uppercase;letter-spacing:.15em;color:rgba(255,255,255,0.35);margin-bottom:16px;">Play Name</div><div style="font-size:clamp(20px,4vw,30px);font-weight:800;line-height:1.25;color:#fff;">${c.back_text}</div>`;
    document.getElementById('fcv-counter').textContent = `${idx + 1} / ${cards.length}`;
    document.getElementById('fcv-fill').style.width = `${((idx + 1) / cards.length) * 100}%`;
    document.getElementById('fcv-prev').disabled = idx === 0;
    document.getElementById('fcv-next').disabled = idx === cards.length - 1;
  }

  function doFlip() {
    flipped = !flipped;
    document.getElementById('fcv-card-wrap').classList.toggle('fcv-flipped', flipped);
  }

  function doNav(dir, mark) {
    if (mark === 'got') gotIt.add(idx);
    if (mark === 'need') needWork.add(idx);
    if (dir > 0 && idx === cards.length - 1) { if (isPlayer) showDone(); return; }
    const next = idx + dir;
    if (next < 0 || next >= cards.length) return;
    idx = next;
    flipped = false;
    const inner = document.getElementById('fcv-card-inner');
    inner.style.transition = 'none';
    document.getElementById('fcv-card-wrap').classList.remove('fcv-flipped');
    void inner.offsetWidth;
    inner.style.transition = '';
    const wrap = document.getElementById('fcv-card-wrap');
    wrap.style.setProperty('--fcv-from', dir > 0 ? '50px' : '-50px');
    wrap.classList.remove('fcv-anim-in');
    void wrap.offsetWidth;
    wrap.classList.add('fcv-anim-in');
    refreshCard();
  }

  function showDone() {
    const g = gotIt.size, n = needWork.size, total = cards.length;
    document.getElementById('fcv-stage').innerHTML = `<div style="text-align:center;color:#fff;padding:24px 32px;max-width:440px;">
      <div style="font-size:60px;margin-bottom:20px;">🎉</div>
      <div style="font-size:26px;font-weight:800;margin-bottom:8px;">Set Complete!</div>
      <div style="font-size:14px;color:rgba(255,255,255,0.45);margin-bottom:32px;">${total} card${total!==1?'s':''} reviewed</div>
      <div style="display:flex;gap:40px;justify-content:center;margin-bottom:36px;">
        <div><div style="font-size:40px;font-weight:800;color:#16a34a;">${g}</div><div style="font-size:11px;color:rgba(255,255,255,0.4);margin-top:6px;text-transform:uppercase;letter-spacing:.08em;">Got It</div></div>
        <div><div style="font-size:40px;font-weight:800;color:rgba(255,255,255,0.45);">${n}</div><div style="font-size:11px;color:rgba(255,255,255,0.4);margin-top:6px;text-transform:uppercase;letter-spacing:.08em;">Need Work</div></div>
      </div>
      <div style="display:flex;flex-direction:column;gap:10px;align-items:center;">
        ${n>0?`<button id="fcv-retry" style="padding:15px 36px;border-radius:100px;background:#16a34a;border:none;color:#fff;font-size:15px;font-weight:700;cursor:pointer;font-family:inherit;width:280px;box-shadow:0 4px 16px rgba(22,163,74,0.35);">Review ${n} Need Work</button>`:''}
        <button id="fcv-done" style="padding:15px 36px;border-radius:100px;background:rgba(255,255,255,0.08);border:1px solid rgba(255,255,255,0.12);color:#fff;font-size:15px;font-weight:600;cursor:pointer;font-family:inherit;width:280px;">Done</button>
      </div>
    </div>`;
    const hint = document.getElementById('fcv-hint'), ctrl = document.getElementById('fcv-controls');
    if (hint) hint.style.display = 'none';
    if (ctrl) ctrl.style.display = 'none';
    document.getElementById('fcv-done').onclick = closeViewer;
    const retryBtn = document.getElementById('fcv-retry');
    if (retryBtn) retryBtn.onclick = () => { const nc = [...needWork].map(i => cards[i]); closeViewer(); openFlashcardViewer(nc, title + ' · Need Work', true); };
  }

  function closeViewer() { ov.remove(); document.removeEventListener('keydown', keyHandler); }

  refreshCard();
  document.getElementById('fcv-card-wrap').addEventListener('click', doFlip);
  document.getElementById('fcv-close').addEventListener('click', closeViewer);
  document.getElementById('fcv-prev').addEventListener('click', () => doNav(-1));
  document.getElementById('fcv-next').addEventListener('click', () => doNav(1));
  if (isPlayer) {
    document.getElementById('fcv-need').addEventListener('click', () => doNav(1, 'need'));
    document.getElementById('fcv-got').addEventListener('click', () => doNav(1, 'got'));
  }

  function keyHandler(e) {
    if (e.key === 'ArrowRight') doNav(1);
    else if (e.key === 'ArrowLeft') doNav(-1);
    else if (e.key === ' ') { e.preventDefault(); doFlip(); }
    else if (e.key === 'Escape') closeViewer();
  }
  document.addEventListener('keydown', keyHandler);

  let tX = 0, tY = 0;
  ov.addEventListener('touchstart', e => { tX = e.touches[0].clientX; tY = e.touches[0].clientY; }, { passive: true });
  ov.addEventListener('touchend', e => {
    const dx = tX - e.changedTouches[0].clientX, dy = Math.abs(tY - e.changedTouches[0].clientY);
    if (Math.abs(dx) > 50 && dy < 80) doNav(dx > 0 ? 1 : -1);
  }, { passive: true });
}
