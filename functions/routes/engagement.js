const express = require('express');
const router = express.Router();
const { db } = require('../firebase');
const { requireAuth } = require('../middleware/authMiddleware');

router.use(requireAuth);

const VALID_SECTIONS = ['playbook', 'installs', 'scouting'];
const MAX_SECTION_SECS_PER_DAY = 3600; // 60 min cap per section

function todayDate() {
  return new Date().toISOString().split('T')[0]; // YYYY-MM-DD UTC
}

function prevDay(dateStr) {
  const d = new Date(dateStr + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().split('T')[0];
}

function getWeekStart(dateStr) {
  const d = new Date(dateStr + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() - d.getUTCDay()); // back to Sunday
  return d.toISOString().split('T')[0];
}

function calcStreak(records, goal) {
  const goalSecs = goal.minutes * 60;
  const metDates = new Set(
    records.filter(r => (r.total_seconds || 0) >= goalSecs).map(r => r.date)
  );
  const today = todayDate();
  let streak = 0;
  // Start from today if met; otherwise start from yesterday
  let checkDate = metDates.has(today) ? today : prevDay(today);
  while (metDates.has(checkDate) && streak < 365) {
    streak++;
    checkDate = prevDay(checkDate);
  }
  return streak;
}

// POST /api/engagement/log — player logs active time for a section
// Body: { section: 'playbook'|'installs'|'scouting', seconds: number }
router.post('/log', async (req, res) => {
  const { section, seconds } = req.body;
  if (!VALID_SECTIONS.includes(section)) {
    return res.status(400).json({ error: 'Invalid section' });
  }
  const secs = Math.min(Math.max(0, parseInt(seconds) || 0), MAX_SECTION_SECS_PER_DAY);
  const uid = req.user.uid;
  const date = todayDate();
  const docId = `${uid}_${date}`;

  try {
    const docRef = db.collection('engagement').doc(docId);
    const doc = await docRef.get();

    if (doc.exists) {
      const existing = doc.data();
      const sections = { ...(existing.sections || {}) };
      const prevSecs = sections[section] || 0;
      // Cap per section at MAX_SECTION_SECS_PER_DAY
      sections[section] = Math.min(prevSecs + secs, MAX_SECTION_SECS_PER_DAY);
      const total = Object.values(sections).reduce((a, b) => a + b, 0);
      await docRef.update({ sections, total_seconds: total, updated_at: new Date().toISOString() });
    } else {
      const cappedSecs = Math.min(secs, MAX_SECTION_SECS_PER_DAY);
      await docRef.set({
        uid,
        date,
        sections: { [section]: cappedSecs },
        total_seconds: cappedSecs,
        updated_at: new Date().toISOString(),
      });
    }
    res.json({ ok: true });
  } catch (err) {
    console.error('POST /engagement/log error:', err);
    res.status(500).json({ error: 'Failed to log engagement' });
  }
});

// GET /api/engagement/summary — current player's engagement summary
router.get('/summary', async (req, res) => {
  const uid = req.user.uid;
  const today = todayDate();

  try {
    const [goalDoc, snap] = await Promise.all([
      db.collection('config').doc('engagement_goal').get(),
      db.collection('engagement').where('uid', '==', uid).orderBy('date', 'desc').limit(30).get(),
    ]);
    const goal = goalDoc.exists ? goalDoc.data() : { type: 'daily', minutes: 20 };
    const records = snap.docs.map(d => d.data());

    const todayRec = records.find(r => r.date === today);
    const todaySecs = todayRec?.total_seconds || 0;
    const todaySections = todayRec?.sections || {};

    const weekStart = getWeekStart(today);
    const weekSecs = records
      .filter(r => r.date >= weekStart && r.date <= today)
      .reduce((sum, r) => sum + (r.total_seconds || 0), 0);

    res.json({
      today_minutes: Math.round((todaySecs / 60) * 10) / 10,
      week_minutes: Math.round((weekSecs / 60) * 10) / 10,
      today_sections: {
        playbook: Math.round(((todaySections.playbook || 0) / 60) * 10) / 10,
        installs:  Math.round(((todaySections.installs  || 0) / 60) * 10) / 10,
        scouting:  Math.round(((todaySections.scouting  || 0) / 60) * 10) / 10,
      },
      streak: calcStreak(records, goal),
      goal,
    });
  } catch (err) {
    console.error('GET /engagement/summary error:', err);
    res.status(500).json({ error: 'Failed to fetch summary' });
  }
});

// GET /api/engagement/streaks — map of uid → streak (for leaderboard)
router.get('/streaks', async (req, res) => {
  try {
    const [goalDoc, snap] = await Promise.all([
      db.collection('config').doc('engagement_goal').get(),
      db.collection('engagement').get(),
    ]);
    const goal = goalDoc.exists ? goalDoc.data() : { type: 'daily', minutes: 20 };

    const byUid = {};
    snap.docs.forEach(doc => {
      const d = doc.data();
      if (!byUid[d.uid]) byUid[d.uid] = [];
      byUid[d.uid].push({ date: d.date, total_seconds: d.total_seconds || 0 });
    });

    const streaks = {};
    for (const [uid, records] of Object.entries(byUid)) {
      records.sort((a, b) => b.date.localeCompare(a.date));
      streaks[uid] = calcStreak(records, goal);
    }
    res.json(streaks);
  } catch (err) {
    console.error('GET /engagement/streaks error:', err);
    res.status(500).json({ error: 'Failed to fetch streaks' });
  }
});

// GET /api/engagement/all — coach sees all player engagement summaries
router.get('/all', async (req, res) => {
  const today = todayDate();
  const weekStart = getWeekStart(today);

  try {
    const [goalDoc, playersSnap, engSnap] = await Promise.all([
      db.collection('config').doc('engagement_goal').get(),
      db.collection('users').where('role', '==', 'player').get(),
      db.collection('engagement').get(),
    ]);
    const goal = goalDoc.exists ? goalDoc.data() : { type: 'daily', minutes: 20 };
    const players = playersSnap.docs.map(d => ({ uid: d.id, ...d.data() }));

    const byUid = {};
    engSnap.docs.forEach(doc => {
      const d = doc.data();
      if (!byUid[d.uid]) byUid[d.uid] = [];
      byUid[d.uid].push({ date: d.date, total_seconds: d.total_seconds || 0 });
    });

    const summaries = players.map(p => {
      const records = (byUid[p.uid] || []).sort((a, b) => b.date.localeCompare(a.date));
      const todayRec = records.find(r => r.date === today);
      const todaySecs = todayRec?.total_seconds || 0;
      const weekSecs = records
        .filter(r => r.date >= weekStart && r.date <= today)
        .reduce((s, r) => s + r.total_seconds, 0);
      return {
        uid: p.uid,
        username: p.username,
        today_minutes: Math.round((todaySecs / 60) * 10) / 10,
        week_minutes:  Math.round((weekSecs  / 60) * 10) / 10,
        streak: calcStreak(records, goal),
      };
    });

    res.json({ summaries, goal });
  } catch (err) {
    console.error('GET /engagement/all error:', err);
    res.status(500).json({ error: 'Failed to fetch engagement data' });
  }
});

module.exports = router;
