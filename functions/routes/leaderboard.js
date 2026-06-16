const express = require('express');
const router = express.Router();
const { db } = require('../firebase');
const { requireAuth, requireCoach } = require('../middleware/authMiddleware');

router.use(requireAuth);

// GET /api/leaderboard/coach — coach sees all players ranked by avg quiz score
router.get('/coach', requireCoach, async (req, res) => {
  try {
    // Get all players
    const playersSnap = await db.collection('users').where('role', '==', 'player').get();
    const players = playersSnap.docs.map(doc => ({ uid: doc.id, ...doc.data() }));

    // Fetch both standalone results and assignment submissions in parallel
    const [resultsSnap, submissionsSnap] = await Promise.all([
      db.collection('results').get(),
      db.collection('submissions').get(),
    ]);

    // Normalize standalone results: { user_id, percentage, date, category }
    const standaloneResults = resultsSnap.docs.map(doc => {
      const d = doc.data();
      return { user_id: d.user_id, percentage: d.percentage || 0, date: d.date, category: d.category || 'general', source: 'standalone' };
    });

    // Normalize assignment submissions: player_id → user_id, completed_at → date
    const assignmentResults = submissionsSnap.docs.map(doc => {
      const d = doc.data();
      return { user_id: d.player_id, percentage: d.percentage || 0, date: d.completed_at, category: 'assignment', source: 'assignment' };
    });

    // Merge all results
    const allResults = [...standaloneResults, ...assignmentResults];

    // Group by user_id
    const resultsByUser = {};
    for (const r of allResults) {
      if (!r.user_id) continue;
      if (!resultsByUser[r.user_id]) resultsByUser[r.user_id] = [];
      resultsByUser[r.user_id].push(r);
    }

    const rankedPlayers = players.map(p => {
      const userResults = resultsByUser[p.uid] || [];
      const pcts = userResults.map(r => r.percentage || 0);
      const avgScore = pcts.length > 0 ? pcts.reduce((a, b) => a + b, 0) / pcts.length : 0;
      const bestScore = pcts.length > 0 ? Math.max(...pcts) : 0;
      const lowestScore = pcts.length > 0 ? Math.min(...pcts) : 0;
      const dates = userResults.map(r => r.date).filter(Boolean).sort();
      const lastActive = dates.length > 0 ? dates[dates.length - 1] : null;
      return {
        id: p.uid,
        username: p.username,
        total_quizzes: userResults.length,
        avg_score: Math.round(avgScore * 10) / 10,
        best_score: Math.round(bestScore * 10) / 10,
        lowest_score: Math.round(lowestScore * 10) / 10,
        last_active: lastActive,
      };
    });

    rankedPlayers.sort((a, b) => b.avg_score - a.avg_score);
    const ranked = rankedPlayers.map((p, i) => ({
      rank: p.avg_score > 0 ? i + 1 : '-',
      ...p,
    }));

    // Recent activity — last 10 results across both sources
    const playerUids = new Set(players.map(p => p.uid));
    const playerResults = allResults.filter(r => playerUids.has(r.user_id));
    playerResults.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    const recentActivity = playerResults.slice(0, 10).map(r => ({
      ...r,
      username: players.find(p => p.uid === r.user_id)?.username || 'Unknown',
    }));

    // Category stats — group by category across all player results
    const categoryMap = {};
    for (const r of playerResults) {
      const cat = r.category || 'general';
      if (!categoryMap[cat]) categoryMap[cat] = { total: 0, sum: 0 };
      categoryMap[cat].total++;
      categoryMap[cat].sum += r.percentage || 0;
    }
    const categoryStats = Object.entries(categoryMap).map(([category, { total, sum }]) => ({
      category,
      avg_score: Math.round((sum / total) * 10) / 10,
      total_attempts: total,
    }));

    res.json({ players: ranked, recent_activity: recentActivity, category_stats: categoryStats });
  } catch (err) {
    console.error('GET /leaderboard/coach error:', err);
    res.status(500).json({ error: 'Failed to fetch leaderboard' });
  }
});

// GET /api/leaderboard — all users ranked, optional ?category filter
router.get('/', async (req, res) => {
  try {
    const { category = 'all', limit = 20 } = req.query;

    // Get all players
    const playersSnap = await db.collection('users').where('role', '==', 'player').get();
    const players = playersSnap.docs.map(doc => ({ uid: doc.id, ...doc.data() }));
    const playerUids = new Set(players.map(p => p.uid));

    // Fetch both standalone results and assignment submissions in parallel
    const [resultsSnap, submissionsSnap] = await Promise.all([
      db.collection('results').get(),
      db.collection('submissions').get(),
    ]);

    // Normalize and merge both sources
    const standaloneResults = resultsSnap.docs.map(doc => {
      const d = doc.data();
      return { user_id: d.user_id, percentage: d.percentage || 0, date: d.date, category: d.category || 'general' };
    });
    const assignmentResults = submissionsSnap.docs.map(doc => {
      const d = doc.data();
      return { user_id: d.player_id, percentage: d.percentage || 0, date: d.completed_at, category: 'assignment' };
    });

    let allResults = [...standaloneResults, ...assignmentResults].filter(r => playerUids.has(r.user_id));
    if (category !== 'all') {
      allResults = allResults.filter(r => r.category === category);
    }

    // Group by user
    const byUser = {};
    for (const r of allResults) {
      if (!byUser[r.user_id]) byUser[r.user_id] = [];
      byUser[r.user_id].push(r);
    }

    const entries = Object.entries(byUser).map(([uid, results]) => {
      const pcts = results.map(r => r.percentage || 0);
      const avgScore = pcts.reduce((a, b) => a + b, 0) / pcts.length;
      const bestScore = Math.max(...pcts);
      const dates = results.map(r => r.date).filter(Boolean).sort();
      const lastQuiz = dates.length > 0 ? dates[dates.length - 1] : null;
      const player = players.find(p => p.uid === uid);
      return {
        id: uid,
        username: player?.username || 'Unknown',
        total_quizzes: results.length,
        avg_score: Math.round(avgScore * 10) / 10,
        best_score: Math.round(bestScore * 10) / 10,
        last_quiz: lastQuiz,
      };
    });

    entries.sort((a, b) => b.avg_score - a.avg_score);
    const ranked = entries.slice(0, parseInt(limit)).map((entry, i) => ({
      rank: i + 1,
      ...entry,
    }));

    res.json(ranked);
  } catch (err) {
    console.error('GET /leaderboard error:', err);
    res.status(500).json({ error: 'Failed to fetch leaderboard' });
  }
});

module.exports = router;
