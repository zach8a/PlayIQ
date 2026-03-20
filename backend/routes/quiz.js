const express = require('express');
const { getDb } = require('../database');
const { authenticateToken } = require('./auth');

const router = express.Router();

// GET /api/quiz/questions?category=all&limit=10
router.get('/questions', authenticateToken, (req, res) => {
  const db = getDb();
  const { category = 'all', limit = 10 } = req.query;
  let query = 'SELECT id, question, option_a, option_b, option_c, option_d, category, difficulty FROM questions';
  const params = [];
  if (category !== 'all') {
    query += ' WHERE category = ?';
    params.push(category);
  }
  query += ' ORDER BY RANDOM() LIMIT ?';
  params.push(parseInt(limit));
  res.json(db.prepare(query).all(...params));
});

// GET /api/quiz/categories
router.get('/categories', authenticateToken, (req, res) => {
  const db = getDb();
  const cats = db.prepare('SELECT DISTINCT category FROM questions').all();
  res.json(cats.map(c => c.category));
});

// GET /api/quiz/stats
router.get('/stats', authenticateToken, (req, res) => {
  const db = getDb();
  const summary = db.prepare(`
    SELECT
      COUNT(*) as total_quizzes,
      AVG(percentage) as avg_score,
      MAX(percentage) as best_score,
      MIN(percentage) as lowest_score,
      SUM(score) as total_correct,
      SUM(total_questions) as total_attempted
    FROM results WHERE user_id = ?
  `).get(req.user.id);

  const by_category = db.prepare(`
    SELECT category, AVG(percentage) as avg_score, COUNT(*) as attempts
    FROM results WHERE user_id = ? GROUP BY category
  `).all(req.user.id);

  res.json({ summary, by_category });
});

// GET /api/quiz/history
router.get('/history', authenticateToken, (req, res) => {
  const db = getDb();
  const history = db.prepare(`
    SELECT r.*, u.username FROM results r
    JOIN users u ON r.user_id = u.id
    WHERE r.user_id = ? ORDER BY r.date DESC LIMIT 20
  `).all(req.user.id);
  res.json(history);
});

// POST /api/quiz/submit
router.post('/submit', authenticateToken, (req, res) => {
  const db = getDb();
  const { answers, category = 'general' } = req.body;
  if (!answers || !Array.isArray(answers) || answers.length === 0) {
    return res.status(400).json({ error: 'Answers array required' });
  }

  let score = 0;
  const results = [];

  for (const answer of answers) {
    const q = db.prepare('SELECT correct_answer, question, option_a, option_b, option_c, option_d FROM questions WHERE id = ?').get(answer.question_id);
    if (!q) continue;
    const isCorrect = answer.selected_answer === q.correct_answer;
    if (isCorrect) score++;
    results.push({
      question_id: answer.question_id,
      question: q.question,
      selected: answer.selected_answer,
      correct: q.correct_answer,
      is_correct: isCorrect,
      options: { A: q.option_a, B: q.option_b, C: q.option_c, D: q.option_d },
    });
  }

  const total = answers.length;
  const percentage = Math.round((score / total) * 100);

  db.prepare('INSERT INTO results (user_id, score, total_questions, percentage, category) VALUES (?, ?, ?, ?, ?)').run(
    req.user.id, score, total, percentage, category
  );

  res.json({ score, total, percentage, grade: getGrade(percentage), results });
});

function getGrade(pct) {
  if (pct >= 90) return 'A';
  if (pct >= 80) return 'B';
  if (pct >= 70) return 'C';
  if (pct >= 60) return 'D';
  return 'F';
}

module.exports = router;
