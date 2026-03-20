const express = require('express');
const { getDb } = require('../database');
const { authenticateToken } = require('./auth');

const router = express.Router();

// GET /api/notifications — get notifications + unread counts for current user
router.get('/', authenticateToken, (req, res) => {
  const db = getDb();
  const notifications = db.prepare(
    'SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 100'
  ).all(req.user.id);

  const byType = {};
  notifications.filter(n => !n.read_status).forEach(n => {
    byType[n.type] = (byType[n.type] || 0) + 1;
  });

  res.json({
    notifications,
    unread: notifications.filter(n => !n.read_status).length,
    byType,
  });
});

// PATCH /api/notifications/read-all
router.patch('/read-all', authenticateToken, (req, res) => {
  const db = getDb();
  db.prepare('UPDATE notifications SET read_status = 1 WHERE user_id = ?').run(req.user.id);
  res.json({ success: true });
});

// PATCH /api/notifications/read-type/:type
router.patch('/read-type/:type', authenticateToken, (req, res) => {
  const db = getDb();
  db.prepare('UPDATE notifications SET read_status = 1 WHERE user_id = ? AND type = ?')
    .run(req.user.id, req.params.type);
  res.json({ success: true });
});

// PATCH /api/notifications/read-quiz/:quizId — mark quiz notification read for current user
router.patch('/read-quiz/:quizId', authenticateToken, (req, res) => {
  const db = getDb();
  db.prepare('UPDATE notifications SET read_status = 1 WHERE user_id = ? AND type = ? AND related_id = ?')
    .run(req.user.id, 'quiz', req.params.quizId);
  res.json({ success: true });
});

// PATCH /api/notifications/:id/read
router.patch('/:id/read', authenticateToken, (req, res) => {
  const db = getDb();
  db.prepare('UPDATE notifications SET read_status = 1 WHERE id = ? AND user_id = ?')
    .run(req.params.id, req.user.id);
  res.json({ success: true });
});

module.exports = router;
