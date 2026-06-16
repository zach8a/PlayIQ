const express = require('express');
const router = express.Router();
const { getDb } = require('../database');
const { authenticateToken } = require('./auth');

router.use(authenticateToken);

const MAX_SECTION_SECS = 3600; // 60 min cap per section per day
const VALID_SECTIONS = ['playbook', 'installs', 'scouting'];

function todayDate() {
  return new Date().toISOString().split('T')[0];
}

function prevDay(d) {
  const dt = new Date(d + 'T00:00:00Z');
  dt.setUTCDate(dt.getUTCDate() - 1);
  return dt.toISOString().split('T')[0];
}

function getWeekStart(d) {
  const dt = new Date(d + 'T00:00:00Z');
  dt.setUTCDate(dt.getUTCDate() - dt.getUTCDay());
  return dt.toISOString().split('T')[0];
}

function getGoal(db) {
  const row = db.prepare("SELECT value FROM config WHERE key = 'engagement_goal'").get();
  if (!row) return { type: 'daily', minutes: 20 };
  try { return JSON.parse(row.value); } catch(e) { return { type: 'daily', minutes: 20 }; }
}

function calcStreak(db, userId, goal) {
  const goalSecs = goal.minutes * 60;
  const today = todayDate();
  // Sum seconds per date for this user
  const rows = db.prepare(`
    SELECT date, SUM(seconds) as total_seconds
    FROM engagement WHERE user_id = ?
    GROUP BY date ORDER BY date DESC LIMIT 60
  `).all(userId);
  const metDates = new Set(rows.filter(r => (r.total_seconds || 0) >= goalSecs).map(r => r.date));
  let streak = 0;
  let check = metDates.has(today) ? today : prevDay(today);
  while (metDates.has(check) && streak < 365) {
    streak++;
    check = prevDay(check);
  }
  return streak;
}

// POST /api/engagement/log
router.post('/log', (req, res) => {
  const { section, seconds } = req.body;
  if (!VALID_SECTIONS.includes(section)) return res.status(400).json({ error: 'Invalid section' });
  const secs = Math.min(Math.max(0, parseInt(seconds) || 0), MAX_SECTION_SECS);
  const db = getDb();
  const date = todayDate();
  const uid = req.user.id;

  // Get current accumulated for this section today
  const row = db.prepare('SELECT seconds FROM engagement WHERE user_id = ? AND date = ? AND section = ?').get(uid, date, section);
  const current = row?.seconds || 0;
  const updated = Math.min(current + secs, MAX_SECTION_SECS);

  if (row) {
    db.prepare('UPDATE engagement SET seconds = ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ? AND date = ? AND section = ?')
      .run(updated, uid, date, section);
  } else {
    db.prepare('INSERT INTO engagement (user_id, date, section, seconds) VALUES (?, ?, ?, ?)').run(uid, date, section, updated);
  }
  res.json({ ok: true });
});

// GET /api/engagement/summary
router.get('/summary', (req, res) => {
  const db = getDb();
  const uid = req.user.id;
  const today = todayDate();
  const weekStart = getWeekStart(today);
  const goal = getGoal(db);

  const todayRows = db.prepare('SELECT section, seconds FROM engagement WHERE user_id = ? AND date = ?').all(uid, today);
  const todaySecs = todayRows.reduce((s, r) => s + r.seconds, 0);
  const todaySections = {};
  for (const r of todayRows) todaySections[r.section] = r.seconds;

  const weekRows = db.prepare('SELECT SUM(seconds) as total FROM engagement WHERE user_id = ? AND date >= ? AND date <= ?').get(uid, weekStart, today);
  const weekSecs = weekRows?.total || 0;

  res.json({
    today_minutes: Math.round((todaySecs / 60) * 10) / 10,
    week_minutes:  Math.round((weekSecs  / 60) * 10) / 10,
    today_sections: {
      playbook: Math.round(((todaySections.playbook || 0) / 60) * 10) / 10,
      installs:  Math.round(((todaySections.installs  || 0) / 60) * 10) / 10,
      scouting:  Math.round(((todaySections.scouting  || 0) / 60) * 10) / 10,
    },
    streak: calcStreak(db, uid, goal),
    goal,
  });
});

// GET /api/engagement/streaks — uid map (numeric IDs here)
router.get('/streaks', (req, res) => {
  const db = getDb();
  const goal = getGoal(db);
  const players = db.prepare("SELECT id FROM users WHERE role = 'player'").all();
  const streaks = {};
  for (const p of players) {
    streaks[p.id] = calcStreak(db, p.id, goal);
  }
  res.json(streaks);
});

// GET /api/engagement/all (coach)
router.get('/all', (req, res) => {
  const db = getDb();
  const today = todayDate();
  const weekStart = getWeekStart(today);
  const goal = getGoal(db);

  const players = db.prepare("SELECT id, username FROM users WHERE role = 'player'").all();
  const summaries = players.map(p => {
    const todayRows = db.prepare('SELECT section, seconds FROM engagement WHERE user_id = ? AND date = ?').all(p.id, today);
    const todaySecs = todayRows.reduce((s, r) => s + r.seconds, 0);
    const weekRow = db.prepare('SELECT SUM(seconds) as total FROM engagement WHERE user_id = ? AND date >= ? AND date <= ?').get(p.id, weekStart, today);
    const weekSecs = weekRow?.total || 0;
    return {
      uid: p.id,
      username: p.username,
      today_minutes: Math.round((todaySecs / 60) * 10) / 10,
      week_minutes:  Math.round((weekSecs  / 60) * 10) / 10,
      streak: calcStreak(db, p.id, goal),
    };
  });
  res.json({ summaries, goal });
});

module.exports = router;
