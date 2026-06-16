const express = require('express');
const router = express.Router();
const { db } = require('../firebase');
const { requireAuth, requireCoach } = require('../middleware/authMiddleware');

router.use(requireAuth);

// GET /api/config/engagement-goal
router.get('/engagement-goal', async (req, res) => {
  try {
    const doc = await db.collection('config').doc('engagement_goal').get();
    if (!doc.exists) return res.json({ type: 'daily', minutes: 20 });
    res.json(doc.data());
  } catch (err) {
    console.error('GET /config/engagement-goal error:', err);
    res.status(500).json({ error: 'Failed to fetch goal' });
  }
});

// POST /api/config/engagement-goal (coach only)
router.post('/engagement-goal', requireCoach, async (req, res) => {
  const { type, minutes } = req.body;
  if (!['daily', 'weekly'].includes(type)) {
    return res.status(400).json({ error: 'type must be daily or weekly' });
  }
  const mins = parseInt(minutes);
  if (isNaN(mins) || mins < 1 || mins > 600) {
    return res.status(400).json({ error: 'minutes must be between 1 and 600' });
  }
  try {
    const goal = {
      type,
      minutes: mins,
      updated_at: new Date().toISOString(),
      updated_by: req.user.uid,
    };
    await db.collection('config').doc('engagement_goal').set(goal);
    res.json(goal);
  } catch (err) {
    console.error('POST /config/engagement-goal error:', err);
    res.status(500).json({ error: 'Failed to save goal' });
  }
});

module.exports = router;
