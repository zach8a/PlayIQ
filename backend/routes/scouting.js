const express = require('express');
const { getDb } = require('../database');
const { authenticateToken } = require('./auth');

const router = express.Router();

// GET /api/scouting — coaches see their own reports; players see all reports
router.get('/', authenticateToken, (req, res) => {
  const db = getDb();
  const reports = req.user.role === 'coach'
    ? db.prepare('SELECT sr.*, u.username as coach_name FROM scouting_reports sr JOIN users u ON sr.coach_id = u.id WHERE sr.coach_id = ? ORDER BY sr.created_at DESC').all(req.user.id)
    : db.prepare('SELECT sr.*, u.username as coach_name FROM scouting_reports sr JOIN users u ON sr.coach_id = u.id ORDER BY sr.created_at DESC').all();
  res.json(reports);
});

// GET /api/scouting/:id — single report (coaches own; players any)
router.get('/:id', authenticateToken, (req, res) => {
  const db = getDb();
  const report = db.prepare('SELECT * FROM scouting_reports WHERE id = ? AND coach_id = ?').get(req.params.id, req.user.id);
  if (!report) return res.status(404).json({ error: 'Report not found' });
  // Players can read any report; coaches can only read their own
  if (req.user.role === 'coach' && report.coach_id !== req.user.id) return res.status(403).json({ error: 'Not your report' });
  res.json(report);
});

// POST /api/scouting — create report
router.post('/', authenticateToken, (req, res) => {
  if (req.user.role !== 'coach') return res.status(403).json({ error: 'Coach access only' });
  const { player_name, title, template_type, content } = req.body;
  if (!player_name?.trim() || !title?.trim() || !content) return res.status(400).json({ error: 'player_name, title, and content are required' });
  const db = getDb();
  const id = db.prepare(
    'INSERT INTO scouting_reports (coach_id, player_name, title, template_type, content) VALUES (?, ?, ?, ?, ?)'
  ).runGetId(req.user.id, player_name.trim(), title.trim(), template_type || 'basic', typeof content === 'string' ? content : JSON.stringify(content));
  const report = db.prepare('SELECT * FROM scouting_reports WHERE id = ?').get(id);
  // Notify all players
  const players = db.prepare("SELECT id FROM users WHERE role = 'player'").all();
  const inotif = db.prepare('INSERT INTO notifications (user_id, type, related_id) VALUES (?, ?, ?)');
  for (const p of players) inotif.run(p.id, 'scouting', id);
  res.status(201).json(report);
});

// PATCH /api/scouting/:id — update report
router.patch('/:id', authenticateToken, (req, res) => {
  if (req.user.role !== 'coach') return res.status(403).json({ error: 'Coach access only' });
  const db = getDb();
  const report = db.prepare('SELECT * FROM scouting_reports WHERE id = ? AND coach_id = ?').get(req.params.id, req.user.id);
  if (!report) return res.status(404).json({ error: 'Report not found' });
  const { player_name, title, content } = req.body;
  db.prepare('UPDATE scouting_reports SET player_name = ?, title = ?, content = ? WHERE id = ?')
    .run(
      player_name?.trim() || report.player_name,
      title?.trim() || report.title,
      content ? (typeof content === 'string' ? content : JSON.stringify(content)) : report.content,
      req.params.id
    );
  res.json({ success: true });
});

// DELETE /api/scouting/:id
router.delete('/:id', authenticateToken, (req, res) => {
  if (req.user.role !== 'coach') return res.status(403).json({ error: 'Coach access only' });
  const db = getDb();
  const report = db.prepare('SELECT * FROM scouting_reports WHERE id = ? AND coach_id = ?').get(req.params.id, req.user.id);
  if (!report) return res.status(404).json({ error: 'Report not found' });
  db.prepare('DELETE FROM scouting_reports WHERE id = ?').run(req.params.id);
  res.json({ success: true });
});

module.exports = router;
