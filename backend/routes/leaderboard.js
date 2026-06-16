const express = require('express');
const { getDb } = require('../database');
const { authenticateToken } = require('./auth');

const router = express.Router();

// GET /api/leaderboard/coach
router.get('/coach', authenticateToken, (req, res) => {
  if (req.user.role !== 'coach') return res.status(403).json({ error: 'Coach access only' });
  const db = getDb();
  const coachId = req.user.id;

  // Only players on this coach's team
  const players = db.prepare(`
    SELECT u.id, u.username,
      COUNT(q.percentage) as total_quizzes,
      COALESCE(AVG(q.percentage), 0) as avg_score,
      COALESCE(MAX(q.percentage), 0) as best_score,
      COALESCE(MIN(q.percentage), 0) as lowest_score,
      MAX(q.date) as last_active
    FROM users u
    LEFT JOIN (
      SELECT user_id, percentage, date FROM results
      UNION ALL
      SELECT player_id AS user_id, percentage, completed_at AS date FROM submissions
    ) q ON u.id = q.user_id
    WHERE u.role = 'player' AND u.coach_id = ?
    GROUP BY u.id, u.username ORDER BY avg_score DESC
  `).all(coachId);

  const recentActivity = db.prepare(`
    SELECT q.user_id, q.percentage, q.date, q.category, u.username FROM (
      SELECT user_id, percentage, date, category FROM results
      UNION ALL
      SELECT player_id AS user_id, percentage, completed_at AS date, 'assignment' AS category FROM submissions
    ) q JOIN users u ON q.user_id = u.id
    WHERE u.role = 'player' AND u.coach_id = ? ORDER BY q.date DESC LIMIT 10
  `).all(coachId);

  const categoryStats = db.prepare(`
    SELECT q.category, AVG(q.percentage) as avg_score, COUNT(*) as total_attempts FROM (
      SELECT user_id, percentage, category FROM results
      UNION ALL
      SELECT player_id AS user_id, percentage, 'assignment' AS category FROM submissions
    ) q JOIN users u ON q.user_id = u.id
    WHERE u.role = 'player' AND u.coach_id = ? GROUP BY q.category
  `).all(coachId);

  const rankedPlayers = players.map((p, i) => ({
    rank: p.avg_score > 0 ? i + 1 : '-',
    ...p,
    avg_score: Math.round(p.avg_score * 10) / 10,
    best_score: Math.round(p.best_score * 10) / 10,
    lowest_score: Math.round(p.lowest_score * 10) / 10,
  }));

  res.json({ players: rankedPlayers, recent_activity: recentActivity, category_stats: categoryStats });
});

// GET /api/leaderboard
router.get('/', authenticateToken, (req, res) => {
  const db = getDb();
  const { category = 'all', limit = 20 } = req.query;

  // Scope to same team
  let teamCoachId = null;
  if (req.user.role === 'player') {
    const p = db.prepare('SELECT coach_id FROM users WHERE id=?').get(req.user.id);
    teamCoachId = p?.coach_id || null;
  } else {
    teamCoachId = req.user.id;
  }
  const teamFilter = teamCoachId ? `AND u.coach_id = ${teamCoachId}` : '';

  let unionQuery = `
    SELECT user_id, percentage, date, category FROM results
    UNION ALL
    SELECT player_id AS user_id, percentage, completed_at AS date, 'assignment' AS category FROM submissions
  `;
  const params = [];
  if (category !== 'all') {
    unionQuery = `
      SELECT user_id, percentage, date, category FROM results WHERE category = ?
      UNION ALL
      SELECT player_id AS user_id, percentage, completed_at AS date, 'assignment' AS category FROM submissions
    `;
    params.push(category);
  }

  const query = `
    SELECT u.id, u.username,
      COUNT(q.percentage) as total_quizzes,
      AVG(q.percentage) as avg_score,
      MAX(q.percentage) as best_score,
      MAX(q.date) as last_quiz
    FROM users u JOIN (${unionQuery}) q ON u.id = q.user_id
    WHERE u.role = 'player' ${teamFilter}
    GROUP BY u.id, u.username ORDER BY avg_score DESC LIMIT ?
  `;
  params.push(parseInt(limit));

  const rows = db.prepare(query).all(...params);
  const ranked = rows.map((entry, i) => ({
    rank: i + 1,
    ...entry,
    avg_score: Math.round(entry.avg_score * 10) / 10,
    best_score: Math.round(entry.best_score * 10) / 10,
  }));

  res.json(ranked);
});

module.exports = router;
