// ── Auth helpers ─────────────────────────────────────────────────
const API_BASE = '/api';
const getToken = () => localStorage.getItem('playiq_token');
const getUser  = () => { const u = localStorage.getItem('playiq_user'); return u ? JSON.parse(u) : null; };
const setAuth  = (token, user) => { localStorage.setItem('playiq_token', token); localStorage.setItem('playiq_user', JSON.stringify(user)); };
const clearAuth = () => { localStorage.removeItem('playiq_token'); localStorage.removeItem('playiq_user'); };

function requireAuth() {
  if (!getToken() || !getUser()) { window.location.href = '/index.html'; return false; }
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
  const token = getToken();
  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(options.headers || {}) },
  });
  if (res.status === 401 || res.status === 403) { clearAuth(); window.location.href = '/index.html'; return null; }
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

// ── API namespaces ────────────────────────────────────────────────
const Auth = {
  async login(username, password) {
    // Use raw fetch (not apiFetch) so 401 shows an error instead of silently redirecting
    const res = await fetch(`${API_BASE}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Invalid credentials');
    setAuth(data.token, data.user);
    return data;
  },
  logout() { clearAuth(); window.location.href = '/index.html'; },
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
    // Always use FormData path (supports file + audience fields)
    const fd = data instanceof FormData ? data : (() => { const f = new FormData(); Object.entries(data).forEach(([k,v])=>f.append(k,v)); return f; })();
    const token = getToken();
    const res = await fetch(`${API_BASE}/posts`, {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body: fd,
    });
    if (res.status === 401 || res.status === 403) { clearAuth(); window.location.href = '/index.html'; return null; }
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
  gradeDrawing(saId, isCorrect, notes) {
    return apiFetch('/assignments/grade-drawing', { method: 'PATCH', body: JSON.stringify({ submission_answer_id: saId, is_correct: isCorrect, notes }) });
  },
  getPlayers() { return apiFetch('/assignments/players'); },
  getUnderstanding() { return apiFetch('/assignments/understanding'); },
  getNeedsHelp() { return apiFetch('/assignments/needs-help'); },
  getUngradedCount() { return apiFetch('/assignments/ungraded-count'); },
  getProfile(playerId) { return apiFetch(`/assignments/profile/${playerId}`); },
  updateProfile(playerId, data) { return apiFetch(`/assignments/profile/${playerId}`, { method: 'PATCH', body: JSON.stringify(data) }); },
  getSubmissionDetail(id) { return apiFetch(`/assignments/submission-detail/${id}`); },
  async uploadRefImage(formData) {
    const token = getToken();
    const res = await fetch(`${API_BASE}/assignments/ref-image`, {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body: formData,
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Upload failed');
    return data;
  },
  refImageUrl(storedName) { return `${API_BASE}/assignments/ref-image/${storedName}`; },
};

const Playbook = {
  getAll() { return apiFetch('/playbook'); },
  delete(id) { return apiFetch(`/playbook/${id}`, { method: 'DELETE' }); },
  togglePin(id) { return apiFetch(`/playbook/${id}/pin`, { method: 'PATCH' }); },
  fileUrl(id) { return `${API_BASE}/playbook/file/${id}`; },
  downloadUrl(id) { return `${API_BASE}/playbook/download/${id}`; },
  logView(playbookId, duration) { return apiFetch('/playbook/views', { method: 'POST', body: JSON.stringify({ playbook_id: playbookId, duration_seconds: duration }) }); },
  async upload(formData) {
    const token = getToken();
    const res = await fetch(`${API_BASE}/playbook`, {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body: formData, // multipart, no Content-Type header — browser sets boundary
    });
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

const Notifications = {
  get() { return apiFetch('/notifications'); },
  markReadAll() { return apiFetch('/notifications/read-all', { method: 'PATCH' }); },
  markReadType(type) { return apiFetch(`/notifications/read-type/${type}`, { method: 'PATCH' }); },
  markReadQuiz(quizId) { return apiFetch(`/notifications/read-quiz/${quizId}`, { method: 'PATCH' }); },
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
        ['coach-dashboard.html?panel=feed',       'fa-house',             'Home'],
        ['coach-dashboard.html?panel=playbook',   'fa-book',              'Playbooks'],
        ['coach-dashboard.html?panel=installs',   'fa-screwdriver-wrench','Installs'],
        ['coach-dashboard.html?panel=scouting',   'fa-binoculars',        'Scouting'],
        ['coach-dashboard.html?panel=quiz-builder','fa-pen-to-square',     'Quiz Builder'],
      ]
    : [['player-dashboard.html?panel=feed','fa-house','Home'],['player-dashboard.html?panel=playbook','fa-book','Playbooks'],['leaderboard.html','fa-trophy','Leaderboard']];

  nav.innerHTML = `
    <a href="/${isCoach ? 'coach-dashboard' : 'player-dashboard'}.html" class="nav-logo">
      <i class="fa-solid fa-football logo-icon"></i>
      <span><span class="logo-text">PlayIQ</span><span class="logo-sub">Football Intelligence</span></span>
    </a>
    <ul class="nav-links">
      ${links.map(([href, icon, label]) => `<li><a href="/${href}" class="${activePage === href ? 'active' : ''}"><i class="fa-solid ${icon}"></i> ${label}</a></li>`).join('')}
    </ul>
    <div class="nav-user">
      <div class="nav-avatar" style="background:${isCoach ? '#22c55e' : '#16a34a'}">${user.username[0].toUpperCase()}</div>
      <div><div style="font-size:13px;font-weight:600;color:#111827;">${user.username}</div><div style="font-size:11px;color:#6b7280;">${user.role}</div></div>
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
    btn.innerHTML = `✔ ${label || 'Submitted!'}`;
    btn.classList.add('btn-success');
    btn.disabled = true;
    btn._stateTimer = setTimeout(() => btnState(btn, 'reset'), 2500);

  } else if (state === 'error') {
    btn.innerHTML = label || '✖ Error — try again';
    btn.classList.add('btn-error');
    btn.disabled = false;
    btn._stateTimer = setTimeout(() => btnState(btn, 'reset'), 2000);

  } else { // 'reset'
    btn.innerHTML = btn._origText;
    btn.disabled = false;
  }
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
