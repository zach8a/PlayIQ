# Onboarding & Team Code System Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add real user registration, a role-selection welcome screen, coach team codes, and full data scoping so players only see their coach's content.

**Architecture:** A new `welcome.html` entry point lets users pick Coach or Player. Coaches register freely and receive a unique 6-character team code. Players enter that code at sign-up and are permanently linked to that coach's team. A database migration (v11) adds `team_code` (coaches) and `coach_id` (players) columns. All data routes are updated to scope by `coach_id` so players only see their own team's posts, playbook, quizzes, and leaderboard.

**Tech Stack:** Node.js/Express backend, SQLite (sql.js), JWT auth, vanilla HTML/JS/CSS frontend, existing styles.css

---

## File Map

### Backend — Modified
- `backend/database.js` — migration v11: add `team_code`, `coach_id` columns; generate codes for existing coaches; link existing players to first coach (seed compat)
- `backend/routes/auth.js` — add `POST /api/auth/register` and `GET /api/auth/validate-code/:code`
- `backend/routes/posts.js` — scope player GET to their coach's posts only
- `backend/routes/playbook.js` — scope player GET to their coach's playbook only
- `backend/routes/assignments.js` — scope player assignment queries to their coach's quizzes
- `backend/routes/leaderboard.js` — scope leaderboard to same-team players only
- `backend/routes/flashcards.js` — scope flashcard sets to player's coach
- `backend/routes/notifications.js` — scope notifications to own data (already user-scoped, verify)

### Frontend — New Files
- `frontend/welcome.html` — role selection screen (Coach / Player buttons)
- `frontend/register.html` — handles both registration flows (coach & player with code)

### Frontend — Modified
- `frontend/index.html` — add "New user? Sign Up" link pointing to `welcome.html`; remove demo buttons (or keep for dev)
- `frontend/coach-dashboard.html` — add team code display in profile/settings panel
- `frontend/player-dashboard.html` — show coach name / team in profile panel
- `frontend/js/api.js` — rewrite `Auth.register()` to use plain JWT (no Firebase), add `Auth.validateCode()`

---

## Task 1: Database Migration v11

**Files:**
- Modify: `backend/database.js`

- [ ] **Step 1: Add migration v11 to `runMigrations()`**

Find the `runMigrations` function in `backend/database.js`. After the v10 block, add:

```js
// v11 — team codes + coach-player linking
try { db.prepare("ALTER TABLE users ADD COLUMN team_code TEXT").run(); } catch(e) {}
try { db.prepare("ALTER TABLE users ADD COLUMN coach_id INTEGER REFERENCES users(id)").run(); } catch(e) {}
// Generate team_code for all existing coaches that don't have one
const coaches = db.prepare("SELECT id FROM users WHERE role='coach' AND (team_code IS NULL OR team_code='')").all();
for (const c of coaches) {
  let code, exists;
  do {
    code = Math.random().toString(36).substring(2,8).toUpperCase();
    exists = db.prepare("SELECT id FROM users WHERE team_code=?").get(code);
  } while(exists);
  db.prepare("UPDATE users SET team_code=? WHERE id=?").run(code, c.id);
}
// Link existing players to first coach (so seed data still works)
const firstCoach = db.prepare("SELECT id FROM users WHERE role='coach' ORDER BY id LIMIT 1").get();
if (firstCoach) {
  db.prepare("UPDATE users SET coach_id=? WHERE role='player' AND coach_id IS NULL").run(firstCoach.id);
}
```

- [ ] **Step 2: Restart server and verify migration ran**

```bash
pkill -f "node server.js"; sleep 1
cd /Users/zacharyochoa/PlayIQ/backend && node server.js &
sleep 2
# Verify columns exist
node -e "
const {getDb}=require('./database');
const db=getDb();
const row=db.prepare('SELECT team_code, coach_id FROM users WHERE role=\"coach\" LIMIT 1').get();
console.log('Coach team_code:', row.team_code);
const p=db.prepare('SELECT coach_id FROM users WHERE role=\"player\" LIMIT 1').get();
console.log('Player coach_id:', p.coach_id);
"
```
Expected output: `Coach team_code: XXXXXX` (6 chars), `Player coach_id: 1`

---

## Task 2: Backend — Registration & Code Validation Endpoints

**Files:**
- Modify: `backend/routes/auth.js`

- [ ] **Step 1: Add `POST /api/auth/register` endpoint**

In `backend/routes/auth.js`, add after the existing `/login` route:

```js
// POST /api/auth/register
router.post('/register', async (req, res) => {
  const { username, password, role, coach_code, position, jersey_number } = req.body;
  if (!username?.trim() || !password || !role) {
    return res.status(400).json({ error: 'Username, password, and role are required.' });
  }
  if (!['coach', 'player'].includes(role)) {
    return res.status(400).json({ error: 'Role must be coach or player.' });
  }
  if (role === 'player' && !coach_code) {
    return res.status(400).json({ error: 'Players must provide a coach code.' });
  }
  const db = getDb();

  // Check username taken
  const existing = db.prepare('SELECT id FROM users WHERE username=?').get(username.trim());
  if (existing) return res.status(409).json({ error: 'Username already taken.' });

  let coachId = null;
  if (role === 'player') {
    const coach = db.prepare("SELECT id FROM users WHERE team_code=? AND role='coach'").get(coach_code.trim().toUpperCase());
    if (!coach) return res.status(404).json({ error: 'Invalid coach code. Ask your coach for their team code.' });
    coachId = coach.id;
  }

  // Generate team_code for coaches
  let teamCode = null;
  if (role === 'coach') {
    let exists;
    do {
      teamCode = Math.random().toString(36).substring(2,8).toUpperCase();
      exists = db.prepare('SELECT id FROM users WHERE team_code=?').get(teamCode);
    } while(exists);
  }

  const hashed = await bcrypt.hash(password, 10);
  const result = db.prepare(
    'INSERT INTO users (username, password, role, team_code, coach_id, position, jersey_number) VALUES (?,?,?,?,?,?,?)'
  ).run(username.trim(), hashed, role, teamCode, coachId, position || null, jersey_number || null);

  const user = { id: result.lastInsertRowid, username: username.trim(), role, team_code: teamCode, coach_id: coachId };
  const token = jwt.sign({ id: user.id, username: user.username, role: user.role }, JWT_SECRET, { expiresIn: '24h' });
  res.status(201).json({ token, user });
});
```

Make sure `bcrypt` and `jwt` are already imported at the top of auth.js (they should be).

- [ ] **Step 2: Add `GET /api/auth/validate-code/:code` endpoint**

```js
// GET /api/auth/validate-code/:code — check if a coach code is valid
router.get('/validate-code/:code', (req, res) => {
  const db = getDb();
  const coach = db.prepare("SELECT id, username FROM users WHERE team_code=? AND role='coach'").get(req.params.code.trim().toUpperCase());
  if (!coach) return res.status(404).json({ error: 'Invalid code' });
  res.json({ valid: true, coach_name: coach.username });
});
```

- [ ] **Step 3: Add `GET /api/auth/me/team-code` — let coach fetch their own code**

```js
// GET /api/auth/me/team-code — coach fetches their own team code
router.get('/me/team-code', authenticateToken, (req, res) => {
  const db = getDb();
  const user = db.prepare('SELECT team_code, coach_id FROM users WHERE id=?').get(req.user.id);
  res.json({ team_code: user.team_code, coach_id: user.coach_id });
});
```

- [ ] **Step 4: Restart server, test endpoints**

```bash
pkill -f "node server.js"; sleep 1; cd /Users/zacharyochoa/PlayIQ/backend && node server.js &
sleep 2

# Test register coach
curl -s -X POST http://localhost:3001/api/auth/register \
  -H "Content-Type: application/json" \
  -d '{"username":"testcoach1","password":"test123","role":"coach"}' | python3 -c "import sys,json; d=json.load(sys.stdin); print('team_code:', d['user']['team_code'])"

# Save the team code from above output, then test player register with it
CODE=$(curl -s -X POST http://localhost:3001/api/auth/register \
  -H "Content-Type: application/json" \
  -d '{"username":"testcoach2","password":"test123","role":"coach"}' | python3 -c "import sys,json; print(json.load(sys.stdin)['user']['team_code'])")
echo "Coach code: $CODE"

curl -s -X POST http://localhost:3001/api/auth/register \
  -H "Content-Type: application/json" \
  -d "{\"username\":\"testplayer1\",\"password\":\"test123\",\"role\":\"player\",\"coach_code\":\"$CODE\"}" | python3 -c "import sys,json; d=json.load(sys.stdin); print('coach_id:', d['user']['coach_id'])"

# Test validate-code
curl -s "http://localhost:3001/api/auth/validate-code/$CODE"
```

Expected: coach registers with a 6-char team_code, player registers with coach_id set, validate-code returns `{"valid":true,"coach_name":"testcoach2"}`

---

## Task 3: Update api.js Auth Functions

**Files:**
- Modify: `frontend/js/api.js`

- [ ] **Step 1: Rewrite `Auth.register()` to use plain JWT (no Firebase)**

Find the existing `Auth.register` function in `frontend/js/api.js` and replace it entirely:

```js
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
```

- [ ] **Step 2: Add `Auth.validateCode()`**

After the `register` function, add:

```js
async validateCode(code) {
  const res = await fetch(`${API_BASE}/auth/validate-code/${encodeURIComponent(code)}`);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Invalid code');
  return data; // { valid: true, coach_name }
},
```

- [ ] **Step 3: Update `Auth.getProfile()` or add team-code fetch if it doesn't exist**

Add after `validateCode`:
```js
async getTeamCode() {
  return apiFetch('/auth/me/team-code');
},
```

---

## Task 4: Data Scoping — Posts, Playbook, Assignments, Leaderboard

**Files:**
- Modify: `backend/routes/posts.js`
- Modify: `backend/routes/playbook.js`
- Modify: `backend/routes/assignments.js`
- Modify: `backend/routes/leaderboard.js`
- Modify: `backend/routes/flashcards.js`

### 4a: Posts — scope player GET to their coach's posts

In `backend/routes/posts.js`, find `router.get('/', ...)` and update the `audienceClause` logic:

```js
router.get('/', authenticateToken, (req, res) => {
  const db = getDb();
  const uid = req.user.id;
  const isPlayer = req.user.role === 'player';

  let coachFilter = '';
  if (isPlayer) {
    // Get this player's coach_id
    const player = db.prepare('SELECT coach_id FROM users WHERE id=?').get(uid);
    const coachId = player?.coach_id;
    if (!coachId) return res.json([]); // no team yet
    coachFilter = `AND p.coach_id = ${coachId}`;
  }

  const audienceClause = isPlayer
    ? `AND (p.audience_type = 'all' OR p.audience_type IS NULL OR p.id IN (SELECT post_id FROM post_audience WHERE player_id = ${uid}))`
    : '';

  const posts = db.prepare(`
    SELECT p.*, u.username as coach_name,
      (SELECT COUNT(*) FROM likes WHERE post_id = p.id) as like_count,
      (SELECT COUNT(*) FROM likes WHERE post_id = p.id AND user_id = ?) as user_liked,
      (SELECT GROUP_CONCAT(u2.username, ', ') FROM post_audience pa JOIN users u2 ON pa.player_id = u2.id WHERE pa.post_id = p.id) as audience_names
    FROM posts p JOIN users u ON p.coach_id = u.id
    WHERE 1=1 ${coachFilter} ${audienceClause}
    ORDER BY p.pinned DESC, p.created_at DESC
    LIMIT 50
  `).all(uid);
  res.json(posts);
});
```

### 4b: Playbook — scope player GET to their coach's playbook

In `backend/routes/playbook.js`, find `router.get('/', ...)`:

```js
router.get('/', authenticateToken, (req, res) => {
  const db = getDb();
  let coachFilter = '';
  if (req.user.role === 'player') {
    const player = db.prepare('SELECT coach_id FROM users WHERE id=?').get(req.user.id);
    if (!player?.coach_id) return res.json([]);
    coachFilter = `AND p.coach_id = ${player.coach_id}`;
  }
  const entries = db.prepare(`
    SELECT p.*, u.username as coach_name
    FROM playbook p JOIN users u ON p.coach_id = u.id
    WHERE 1=1 ${coachFilter}
    ORDER BY p.pinned DESC, p.created_at DESC
  `).all();
  res.json(entries);
});
```

### 4c: Assignments/Quizzes — scope player to their coach's quizzes

In `backend/routes/assignments.js`, find the player branch of `router.get('/quizzes', ...)` and add coach scoping.

Find:
```js
// player: show assigned quizzes
```
And update the player query to add `AND q.coach_id = (SELECT coach_id FROM users WHERE id = ?)`.

The exact edit: in the player branch, change the WHERE clause to include:
```sql
AND q.coach_id = (SELECT coach_id FROM users WHERE id = ?)
```
and add `req.user.id` to the `.all()` params accordingly.

### 4d: Leaderboard — scope to same-team players

In `backend/routes/leaderboard.js`, find where it fetches player data and add team scoping.

For the player endpoint (GET /leaderboard), add a filter so only players with the same `coach_id` as the requesting user are shown:

```js
// For player requesting leaderboard:
const player = db.prepare('SELECT coach_id FROM users WHERE id=?').get(req.user.id);
const coachId = player?.coach_id;
// Add WHERE u.coach_id = ? to all player leaderboard queries
```

For the coach endpoint, already scoped to their own players by design — just ensure it filters `WHERE u.coach_id = req.user.id`.

### 4e: Flashcards — scope to player's coach

In `backend/routes/flashcards.js`, find `router.get('/', ...)` and add:

```js
let coachFilter = '';
if (req.user.role === 'player') {
  const player = db.prepare('SELECT coach_id FROM users WHERE id=?').get(req.user.id);
  if (!player?.coach_id) return res.json([]);
  coachFilter = `WHERE fs.coach_id = ${player.coach_id}`;
} else {
  coachFilter = `WHERE fs.coach_id = ${req.user.id}`;
}
```

- [ ] **Step 1: Apply all 5 scoping changes above (4a–4e)**

- [ ] **Step 2: Restart server and verify**

```bash
pkill -f "node server.js"; sleep 1; cd /Users/zacharyochoa/PlayIQ/backend && node server.js &
sleep 2

# Login as player linked to coach_smith, check posts only from coach_smith
TOKEN=$(curl -s -X POST http://localhost:3001/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"username":"qb_mahomes","password":"player123"}' | python3 -c "import sys,json; print(json.load(sys.stdin)['token'])")
curl -s http://localhost:3001/api/posts -H "Authorization: Bearer $TOKEN" | python3 -c "
import sys,json
posts=json.load(sys.stdin)
coaches=set(p['coach_name'] for p in posts)
print('Coaches in posts:', coaches)
print('Post count:', len(posts))
"
```

Expected: Only posts from the player's assigned coach appear.

---

## Task 5: Welcome Screen (`welcome.html`)

**Files:**
- Create: `frontend/welcome.html`

- [ ] **Step 1: Create `frontend/welcome.html`**

```html
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>PlayIQ — Welcome</title>
  <link rel="stylesheet" href="/css/styles.css">
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.0/css/all.min.css">
  <style>
    body { min-height: 100vh; display: flex; flex-direction: column; align-items: center; justify-content: center; background: var(--bg); padding: 24px; }
    .welcome-logo { font-size: 36px; font-weight: 900; color: var(--accent-blue, #2563eb); margin-bottom: 8px; letter-spacing: -1px; }
    .welcome-sub { font-size: 15px; color: var(--text-muted); margin-bottom: 48px; text-align: center; }
    .welcome-cards { display: flex; gap: 20px; flex-wrap: wrap; justify-content: center; width: 100%; max-width: 520px; }
    .welcome-card {
      flex: 1; min-width: 200px; max-width: 240px;
      border: 2px solid var(--border); border-radius: 16px;
      padding: 32px 24px; text-align: center; cursor: pointer;
      background: var(--card); transition: border-color 0.2s, transform 0.15s, box-shadow 0.2s;
      text-decoration: none; color: var(--text);
    }
    .welcome-card:hover { border-color: var(--accent-blue, #2563eb); transform: translateY(-3px); box-shadow: 0 8px 24px rgba(37,99,235,0.12); }
    .welcome-card .wc-icon { font-size: 40px; margin-bottom: 16px; }
    .welcome-card .wc-title { font-size: 20px; font-weight: 800; margin-bottom: 8px; }
    .welcome-card .wc-desc { font-size: 13px; color: var(--text-muted); line-height: 1.5; }
    .welcome-login { margin-top: 32px; font-size: 14px; color: var(--text-muted); }
    .welcome-login a { color: var(--accent-blue, #2563eb); font-weight: 600; text-decoration: none; }
  </style>
  <script src="/js/api.js"></script>
</head>
<body>
  <div class="welcome-logo">PlayIQ</div>
  <div class="welcome-sub">Football Intelligence Platform</div>

  <div class="welcome-cards">
    <a class="welcome-card" href="/register.html?role=coach">
      <div class="wc-icon">📋</div>
      <div class="wc-title">I'm a Coach</div>
      <div class="wc-desc">Create your team, build quizzes, and track player progress.</div>
    </a>
    <a class="welcome-card" href="/register.html?role=player">
      <div class="wc-icon">🏈</div>
      <div class="wc-title">I'm a Player</div>
      <div class="wc-desc">Enter your coach's team code to join your roster.</div>
    </a>
  </div>

  <div class="welcome-login">
    Already have an account? <a href="/index.html">Sign in</a>
  </div>

  <script>
    // Redirect if already logged in
    const u = getUser();
    const t = localStorage.getItem('playiq_token');
    if (u && t) {
      window.location.href = u.role === 'coach' ? '/coach-dashboard.html' : '/player-dashboard.html';
    }
  </script>
</body>
</html>
```

---

## Task 6: Registration Screen (`register.html`)

**Files:**
- Create: `frontend/register.html`

- [ ] **Step 1: Create `frontend/register.html`**

This single page handles both coach and player flows, switching based on `?role=` query param.

```html
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>PlayIQ — Create Account</title>
  <link rel="stylesheet" href="/css/styles.css">
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.0/css/all.min.css">
  <style>
    body { min-height: 100vh; display: flex; flex-direction: column; align-items: center; justify-content: center; background: var(--bg); padding: 24px; }
    .reg-box { background: var(--card); border: 1px solid var(--border); border-radius: 16px; padding: 36px 32px; width: 100%; max-width: 420px; }
    .reg-back { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; color: var(--text-muted); text-decoration: none; margin-bottom: 24px; }
    .reg-back:hover { color: var(--text); }
    .reg-title { font-size: 22px; font-weight: 800; margin-bottom: 4px; }
    .reg-sub { font-size: 14px; color: var(--text-muted); margin-bottom: 28px; }
    .code-preview { background: var(--bg); border: 1px solid var(--border); border-radius: 8px; padding: 10px 14px; font-size: 13px; color: var(--text-muted); margin-bottom: 8px; display: none; }
    .code-preview.valid { border-color: #16a34a; color: #16a34a; }
    .code-preview.invalid { border-color: #dc2626; color: #dc2626; }
    .reg-login { margin-top: 20px; text-align: center; font-size: 13px; color: var(--text-muted); }
    .reg-login a { color: var(--accent-blue, #2563eb); font-weight: 600; text-decoration: none; }
  </style>
  <script src="/js/api.js"></script>
</head>
<body>
  <div class="reg-box">
    <a class="reg-back" href="/welcome.html"><i class="fa-solid fa-arrow-left"></i> Back</a>
    <div id="reg-title" class="reg-title"></div>
    <div id="reg-sub" class="reg-sub"></div>

    <div id="reg-alert" style="display:none;" class="alert"></div>

    <form id="reg-form" onsubmit="submitReg(event)">
      <!-- Coach code field (player only) -->
      <div id="code-field" style="display:none;" class="form-group">
        <label class="form-label">Coach Team Code</label>
        <input type="text" id="coach-code" class="form-input" placeholder="e.g. AB12CD" maxlength="6"
          style="text-transform:uppercase;letter-spacing:2px;font-weight:700;font-size:18px;"
          oninput="validateCodeLive(this.value)">
        <div id="code-preview" class="code-preview"></div>
      </div>

      <div class="form-group">
        <label class="form-label">Username</label>
        <input type="text" id="reg-username" class="form-input" placeholder="Choose a username" autocomplete="username">
      </div>

      <div class="form-group">
        <label class="form-label">Password</label>
        <input type="password" id="reg-password" class="form-input" placeholder="At least 6 characters" autocomplete="new-password">
      </div>

      <!-- Player extras -->
      <div id="player-extras" style="display:none;">
        <div class="form-group">
          <label class="form-label">Position <span style="color:var(--text-muted);font-size:12px;">(optional)</span></label>
          <select id="reg-position" class="form-input">
            <option value="">Select position</option>
            <option>QB</option><option>RB</option><option>WR</option><option>TE</option>
            <option>OL</option><option>DL</option><option>LB</option><option>DB</option><option>K</option><option>P</option>
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">Jersey Number <span style="color:var(--text-muted);font-size:12px;">(optional)</span></label>
          <input type="text" id="reg-jersey" class="form-input" placeholder="#" maxlength="3">
        </div>
      </div>

      <button type="submit" class="btn btn-primary" style="width:100%;margin-top:8px;" id="reg-btn">Create Account</button>
    </form>

    <div class="reg-login">Already have an account? <a href="/index.html">Sign in</a></div>
  </div>

  <script>
    const role = new URLSearchParams(window.location.search).get('role') || 'player';
    const isCoach = role === 'coach';

    // Redirect if already logged in
    const u = getUser();
    const t = localStorage.getItem('playiq_token');
    if (u && t) window.location.href = u.role === 'coach' ? '/coach-dashboard.html' : '/player-dashboard.html';

    document.getElementById('reg-title').textContent = isCoach ? 'Create Coach Account' : 'Join Your Team';
    document.getElementById('reg-sub').textContent = isCoach
      ? 'Set up your account to manage your roster and build your playbook.'
      : 'Enter the team code your coach gave you, then create your account.';
    if (!isCoach) {
      document.getElementById('code-field').style.display = 'block';
      document.getElementById('player-extras').style.display = 'block';
    }

    let codeValid = isCoach; // coaches don't need a code
    let codeTimer = null;

    async function validateCodeLive(val) {
      const preview = document.getElementById('code-preview');
      const clean = val.trim().toUpperCase();
      preview.style.display = 'block';
      if (clean.length < 6) {
        preview.className = 'code-preview';
        preview.textContent = 'Enter 6-character code';
        codeValid = false;
        return;
      }
      preview.className = 'code-preview';
      preview.textContent = 'Checking...';
      clearTimeout(codeTimer);
      codeTimer = setTimeout(async () => {
        try {
          const d = await Auth.validateCode(clean);
          preview.className = 'code-preview valid';
          preview.textContent = `✓ Coach: ${d.coach_name}`;
          codeValid = true;
        } catch {
          preview.className = 'code-preview invalid';
          preview.textContent = '✗ Invalid code — ask your coach';
          codeValid = false;
        }
      }, 400);
    }

    async function submitReg(e) {
      e.preventDefault();
      const alertEl = document.getElementById('reg-alert');
      alertEl.style.display = 'none';

      if (!isCoach && !codeValid) {
        alertEl.className = 'alert alert-error';
        alertEl.textContent = 'Please enter a valid coach team code.';
        alertEl.style.display = 'block';
        return;
      }

      const username = document.getElementById('reg-username').value.trim();
      const password = document.getElementById('reg-password').value;
      if (!username) { showFieldError('Username is required.'); return; }
      if (password.length < 6) { showFieldError('Password must be at least 6 characters.'); return; }

      const btn = document.getElementById('reg-btn');
      btn.disabled = true;
      btn.textContent = 'Creating account...';

      try {
        const opts = {};
        if (!isCoach) {
          opts.coach_code = document.getElementById('coach-code').value.trim().toUpperCase();
          opts.position = document.getElementById('reg-position').value;
          opts.jersey_number = document.getElementById('reg-jersey').value.trim();
        }
        const user = await Auth.register(username, password, role, opts);
        window.location.href = user.role === 'coach' ? '/coach-dashboard.html' : '/player-dashboard.html';
      } catch(err) {
        alertEl.className = 'alert alert-error';
        alertEl.textContent = err.message || 'Registration failed. Try again.';
        alertEl.style.display = 'block';
        btn.disabled = false;
        btn.textContent = 'Create Account';
      }
    }

    function showFieldError(msg) {
      const alertEl = document.getElementById('reg-alert');
      alertEl.className = 'alert alert-error';
      alertEl.textContent = msg;
      alertEl.style.display = 'block';
    }
  </script>
</body>
</html>
```

---

## Task 7: Update Login Page

**Files:**
- Modify: `frontend/index.html`

- [ ] **Step 1: Add "New user? Sign Up" link to `index.html`**

Find the login form footer area in `frontend/index.html` and add below the login button:

```html
<div style="text-align:center;margin-top:16px;font-size:14px;color:var(--text-muted);">
  New user? <a href="/welcome.html" style="color:var(--accent-blue,#2563eb);font-weight:600;text-decoration:none;">Create an account</a>
</div>
```

---

## Task 8: Show Team Code in Coach Dashboard

**Files:**
- Modify: `frontend/coach-dashboard.html`

- [ ] **Step 1: Find the profile/settings section in coach-dashboard.html**

Search for `profile` or `settings` panel in the coach dashboard. Find where coach profile info is displayed.

- [ ] **Step 2: Add team code display**

In the coach profile section, add a team code display card:

```html
<div class="card" style="margin-bottom:16px;">
  <h3 style="font-size:13px;font-weight:700;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.5px;margin-bottom:12px;">Your Team Code</h3>
  <div style="display:flex;align-items:center;gap:12px;">
    <div id="coach-team-code" style="font-size:28px;font-weight:900;letter-spacing:4px;color:var(--accent-blue,#2563eb);font-family:monospace;">------</div>
    <button class="btn btn-secondary btn-sm" onclick="copyTeamCode()"><i class="fa-solid fa-copy"></i> Copy</button>
  </div>
  <div style="font-size:12px;color:var(--text-muted);margin-top:8px;">Share this code with your players so they can join your team.</div>
</div>
```

- [ ] **Step 3: Add JS to load and copy the team code**

In coach-dashboard.html's script section, add:

```js
async function loadTeamCode() {
  try {
    const data = await Auth.getTeamCode();
    if (data.team_code) {
      document.getElementById('coach-team-code').textContent = data.team_code;
    }
  } catch(e) {}
}

function copyTeamCode() {
  const code = document.getElementById('coach-team-code').textContent;
  navigator.clipboard.writeText(code).then(() => showToast('Team code copied!'));
}
```

- [ ] **Step 4: Call `loadTeamCode()` when the profile panel loads**

Find where the profile panel is initialized (look for `showPanel('profile')` or similar) and add `loadTeamCode()` call.

---

## Task 9: Restart & End-to-End Test

- [ ] **Step 1: Restart server**

```bash
pkill -f "node server.js"; sleep 1; cd /Users/zacharyochoa/PlayIQ/backend && node server.js &
sleep 2 && echo "Server up"
```

- [ ] **Step 2: Open browser and test full flow**

```bash
open http://localhost:3001/welcome.html
```

Test the following flows:
1. Click "I'm a Coach" → fill out registration → land on coach dashboard
2. Find team code in coach profile settings
3. Open incognito → click "I'm a Player" → enter coach code → register → land on player dashboard
4. Verify player only sees that coach's posts/playbook in their feed
5. Verify existing demo accounts still work via `index.html` login

- [ ] **Step 3: Verify data scoping**

Login as `qb_mahomes` — should only see posts/playbook from their linked coach. Login as `coach_smith` — should see their team code in profile.

---

## Task 10: Update `index.html` redirect for new users

**Files:**
- Modify: `frontend/index.html`

- [ ] **Step 1: Ensure the login page redirects to `welcome.html` for sign-ups only**

The existing auto-redirect logic already handles logged-in users. Just confirm the "Create an account" link from Task 7 is in place and points to `/welcome.html`.

No other changes needed — existing users can still log in normally via `index.html`.

---

## Notes

- **Demo accounts**: Seed data players are linked to `coach_smith` (first coach) via migration v11. Demo login still works.
- **Existing data**: All existing posts/playbook entries remain visible to `qb_mahomes` etc. because they're linked to `coach_smith` via migration v11.
- **No Firebase auth**: Registration uses plain JWT — same as login. Firebase is only used for file storage (playbook uploads), which is unchanged.
- **Username uniqueness**: Enforced at DB level via `UNIQUE` constraint on `users.username`.
