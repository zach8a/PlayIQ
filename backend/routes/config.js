const express = require('express');
const router = express.Router();
const { getDb } = require('../database');
const { authenticateToken } = require('./auth');

router.use(authenticateToken);

// GET /api/config/engagement-goal
router.get('/engagement-goal', (req, res) => {
  const db = getDb();
  const row = db.prepare("SELECT value FROM config WHERE key = 'engagement_goal'").get();
  if (!row) return res.json({ type: 'daily', minutes: 20 });
  try { res.json(JSON.parse(row.value)); }
  catch(e) { res.json({ type: 'daily', minutes: 20 }); }
});

// POST /api/config/engagement-goal (coach only)
router.post('/engagement-goal', (req, res) => {
  if (req.user.role !== 'coach') return res.status(403).json({ error: 'Coach access only' });
  const { type, minutes } = req.body;
  if (!['daily', 'weekly'].includes(type)) return res.status(400).json({ error: 'type must be daily or weekly' });
  const mins = parseInt(minutes);
  if (isNaN(mins) || mins < 1 || mins > 600) return res.status(400).json({ error: 'minutes must be 1–600' });
  const goal = { type, minutes: mins, updated_at: new Date().toISOString() };
  const db = getDb();
  db.prepare("INSERT OR REPLACE INTO config (key, value, updated_at) VALUES ('engagement_goal', ?, CURRENT_TIMESTAMP)")
    .run(JSON.stringify(goal));
  res.json(goal);
});

module.exports = router;
