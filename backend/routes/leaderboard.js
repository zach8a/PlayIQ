const express = require('express');
const { getDb } = require('../database');
const { authenticateToken } = require('./auth');

const router = express.Router();

// GET /api/leaderboard/coach
router.get('/coach', authenticateToken, (req, res) => {
  if (req.user.role !== 'coach') return res.status(403).json({ error: 'Coach access only' });
  const db = getDb();

  const players = db.prepare(`
    SELECT u.id, u.username,
      COUNT(r.id) as total_quizzes,
      COALESCE(AVG(r.percentage), 0) as avg_score,
      COALESCE(MAX(r.percentage), 0) as best_score,
      COALESCE(MIN(r.percentage), 0) as lowest_score,
      MAX(r.date) as last_active
    FROM users u LEFT JOIN results r ON u.id = r.user_id
    WHERE u.role = 'player'
    GROUP BY u.id, u.username ORDER BY avg_score DESC
  `).all();

  const recentActivity = db.prepare(`
    SELECT r.*, u.username FROM results r
    JOIN users u ON r.user_id = u.id
    WHERE u.role = 'player' ORDER BY r.date DESC LIMIT 10
  `).all();

  const categoryStats = db.prepare(`
    SELECT r.category, AVG(r.percentage) as avg_score, COUNT(*) as total_attempts
    FROM results r JOIN users u ON r.user_id = u.id
    WHERE u.role = 'player' GROUP BY r.category
  `).all();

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

  let query = `
    SELECT u.id, u.username,
      COUNT(r.id) as total_quizzes,
      AVG(r.percentage) as avg_score,
      MAX(r.percentage) as best_score,
      MAX(r.date) as last_quiz
    FROM users u JOIN results r ON u.id = r.user_id
    WHERE u.role = 'player'
  `;
  const params = [];
  if (category !== 'all') {
    query += ' AND r.category = ?';
    params.push(category);
  }
  query += ' GROUP BY u.id, u.username ORDER BY avg_score DESC LIMIT ?';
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
