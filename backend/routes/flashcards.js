const express = require('express');
const { getDb } = require('../database');
const { authenticateToken } = require('./auth');

const router = express.Router();

// GET /api/flashcards/sets — sets scoped to player's coach or coach's own sets
router.get('/sets', authenticateToken, (req, res) => {
  const db = getDb();
  let coachFilter = '';
  if (req.user.role === 'player') {
    const player = db.prepare('SELECT coach_id FROM users WHERE id=?').get(req.user.id);
    if (!player?.coach_id) return res.json([]);
    coachFilter = `WHERE fs.coach_id = ${player.coach_id}`;
  } else {
    coachFilter = `WHERE fs.coach_id = ${req.user.id}`;
  }
  const sets = db.prepare(`
    SELECT fs.*, u.username as coach_name
    FROM flashcard_sets fs JOIN users u ON fs.coach_id = u.id
    ${coachFilter}
    ORDER BY fs.created_at DESC
  `).all();
  res.json(sets);
});

// GET /api/flashcards/sets/:id/cards — cards in a set
router.get('/sets/:id/cards', authenticateToken, (req, res) => {
  const db = getDb();
  const set = db.prepare('SELECT id FROM flashcard_sets WHERE id = ?').get(parseInt(req.params.id));
  if (!set) return res.status(404).json({ error: 'Set not found' });
  const cards = db.prepare(`
    SELECT * FROM flashcards WHERE set_id = ? ORDER BY order_index ASC
  `).all(set.id);
  res.json(cards);
});

// POST /api/flashcards/sets — coach creates a set with cards
router.post('/sets', authenticateToken, (req, res) => {
  if (req.user.role !== 'coach') return res.status(403).json({ error: 'Coach only' });
  const db = getDb();
  const { title, source_type, cards } = req.body;
  if (!title?.trim()) return res.status(400).json({ error: 'Title required' });
  if (!Array.isArray(cards) || cards.length === 0) return res.status(400).json({ error: 'At least one card required' });

  const setId = db.prepare(`
    INSERT INTO flashcard_sets (coach_id, title, source_type, card_count)
    VALUES (?, ?, ?, ?)
  `).runGetId(req.user.id, title.trim(), source_type || 'custom', cards.length);

  const insertCard = db.prepare(`
    INSERT INTO flashcards (set_id, front_image_url, front_label, back_text, back_image_url, order_index)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  cards.forEach((card, i) => {
    insertCard.run(setId, card.front_image_url || null, card.front_label || null, card.back_text || card.front_label || '', card.back_image_url || null, i);
  });

  const created = db.prepare('SELECT * FROM flashcard_sets WHERE id = ?').get(setId);
  res.status(201).json(created);
});

// DELETE /api/flashcards/sets/:id — coach deletes own set
router.delete('/sets/:id', authenticateToken, (req, res) => {
  if (req.user.role !== 'coach') return res.status(403).json({ error: 'Coach only' });
  const db = getDb();
  const set = db.prepare('SELECT * FROM flashcard_sets WHERE id = ?').get(parseInt(req.params.id));
  if (!set) return res.status(404).json({ error: 'Set not found' });
  if (set.coach_id !== req.user.id) return res.status(403).json({ error: 'Not your set' });

  db.prepare('DELETE FROM flashcards WHERE set_id = ?').run(set.id);
  db.prepare('DELETE FROM flashcard_sets WHERE id = ?').run(set.id);
  res.json({ success: true });
});

module.exports = router;
