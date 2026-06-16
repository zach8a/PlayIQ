const express = require('express');
const router = express.Router();
const { db } = require('../firebase');
const { requireAuth } = require('../middleware/authMiddleware');

router.use(requireAuth);

function getGrade(pct) {
  if (pct >= 90) return 'A';
  if (pct >= 80) return 'B';
  if (pct >= 70) return 'C';
  if (pct >= 60) return 'D';
  return 'F';
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// GET /api/quiz/questions?category=all&limit=10
router.get('/questions', async (req, res) => {
  try {
    const { category = 'all', limit = 10 } = req.query;
    const parsedLimit = parseInt(limit) || 10;

    let snap;
    if (category !== 'all') {
      snap = await db.collection('questions').where('category', '==', category).limit(100).get();
    } else {
      snap = await db.collection('questions').limit(100).get();
    }

    const questions = snap.docs.map(doc => ({
      id: doc.id,
      question: doc.data().question,
      option_a: doc.data().option_a,
      option_b: doc.data().option_b,
      option_c: doc.data().option_c,
      option_d: doc.data().option_d,
      category: doc.data().category,
      difficulty: doc.data().difficulty,
      // Note: correct_answer is intentionally excluded from this response
    }));

    const randomized = shuffle(questions).slice(0, parsedLimit);
    res.json(randomized);
  } catch (err) {
    console.error('GET /quiz/questions error:', err);
    res.status(500).json({ error: 'Failed to fetch questions' });
  }
});

// GET /api/quiz/categories
router.get('/categories', async (req, res) => {
  try {
    const snap = await db.collection('questions').get();
    const categories = [...new Set(snap.docs.map(doc => doc.data().category).filter(Boolean))];
    res.json(categories);
  } catch (err) {
    console.error('GET /quiz/categories error:', err);
    res.status(500).json({ error: 'Failed to fetch categories' });
  }
});

// GET /api/quiz/stats
router.get('/stats', async (req, res) => {
  try {
    const uid = req.user.uid;
    const snap = await db.collection('results').where('user_id', '==', uid).get();
    const results = snap.docs.map(doc => doc.data());

    if (results.length === 0) {
      return res.json({
        summary: {
          total_quizzes: 0,
          avg_score: 0,
          best_score: 0,
          lowest_score: 0,
          total_correct: 0,
          total_attempted: 0,
        },
        by_category: [],
      });
    }

    const pcts = results.map(r => r.percentage || 0);
    const summary = {
      total_quizzes: results.length,
      avg_score: Math.round((pcts.reduce((a, b) => a + b, 0) / pcts.length) * 10) / 10,
      best_score: Math.max(...pcts),
      lowest_score: Math.min(...pcts),
      total_correct: results.reduce((s, r) => s + (r.score || 0), 0),
      total_attempted: results.reduce((s, r) => s + (r.total_questions || 0), 0),
    };

    // Group by category
    const catMap = {};
    for (const r of results) {
      const cat = r.category || 'general';
      if (!catMap[cat]) catMap[cat] = { sum: 0, count: 0 };
      catMap[cat].sum += r.percentage || 0;
      catMap[cat].count++;
    }
    const by_category = Object.entries(catMap).map(([category, { sum, count }]) => ({
      category,
      avg_score: Math.round((sum / count) * 10) / 10,
      attempts: count,
    }));

    res.json({ summary, by_category });
  } catch (err) {
    console.error('GET /quiz/stats error:', err);
    res.status(500).json({ error: 'Failed to fetch stats' });
  }
});

// GET /api/quiz/history
router.get('/history', async (req, res) => {
  try {
    const uid = req.user.uid;
    // Requires Firestore index: results (user_id ASC, date DESC)
    const snap = await db
      .collection('results')
      .where('user_id', '==', uid)
      .orderBy('date', 'desc')
      .limit(20)
      .get();

    const history = snap.docs.map(doc => ({
      id: doc.id,
      ...doc.data(),
      username: req.user.username,
    }));
    res.json(history);
  } catch (err) {
    console.error('GET /quiz/history error:', err);
    res.status(500).json({ error: 'Failed to fetch history' });
  }
});

// POST /api/quiz/submit
router.post('/submit', async (req, res) => {
  try {
    const { answers, category = 'general' } = req.body;
    if (!answers || !Array.isArray(answers) || answers.length === 0) {
      return res.status(400).json({ error: 'Answers array required' });
    }

    // Fetch all referenced questions
    const questionIds = [...new Set(answers.map(a => a.question_id).filter(Boolean))];
    const questionDocs = await Promise.all(
      questionIds.map(id => db.collection('questions').doc(id).get())
    );
    const questionMap = {};
    for (const doc of questionDocs) {
      if (doc.exists) questionMap[doc.id] = { id: doc.id, ...doc.data() };
    }

    let score = 0;
    const results = [];

    for (const answer of answers) {
      const q = questionMap[answer.question_id];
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
    const percentage = total > 0 ? Math.round((score / total) * 100) : 0;

    await db.collection('results').add({
      user_id: req.user.uid,
      username: req.user.username,
      score,
      total_questions: total,
      percentage,
      category,
      date: new Date().toISOString(),
    });

    res.json({ score, total, percentage, grade: getGrade(percentage), results });
  } catch (err) {
    console.error('POST /quiz/submit error:', err);
    res.status(500).json({ error: 'Failed to submit quiz' });
  }
});

module.exports = router;
