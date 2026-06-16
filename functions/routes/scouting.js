const express = require('express');
const router = express.Router();
const { db } = require('../firebase');
const { requireAuth, requireCoach } = require('../middleware/authMiddleware');

router.use(requireAuth);

// GET /api/scouting — coaches see their own reports; players see all reports
router.get('/', async (req, res) => {
  try {
    let snap;
    if (req.user.role === 'coach') {
      snap = await db
        .collection('scouting')
        .where('coach_id', '==', req.user.uid)
        .orderBy('created_at', 'desc')
        .get();
    } else {
      snap = await db
        .collection('scouting')
        .orderBy('created_at', 'desc')
        .get();
    }
    const reports = snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    res.json(reports);
  } catch (err) {
    console.error('GET /scouting error:', err);
    res.status(500).json({ error: 'Failed to fetch scouting reports' });
  }
});

// GET /api/scouting/:id — single report
router.get('/:id', async (req, res) => {
  try {
    const snap = await db.collection('scouting').doc(req.params.id).get();
    if (!snap.exists) return res.status(404).json({ error: 'Report not found' });

    const report = { id: snap.id, ...snap.data() };

    // Coaches can only read their own reports
    if (req.user.role === 'coach' && report.coach_id !== req.user.uid) {
      return res.status(403).json({ error: 'Not your report' });
    }

    res.json(report);
  } catch (err) {
    console.error('GET /scouting/:id error:', err);
    res.status(500).json({ error: 'Failed to fetch scouting report' });
  }
});

// POST /api/scouting — create report (coach only), notify all players
router.post('/', requireCoach, async (req, res) => {
  try {
    const { player_name, title, template_type, content } = req.body;
    if (!player_name?.trim() || !title?.trim() || !content) {
      return res.status(400).json({ error: 'player_name, title, and content are required' });
    }

    const now = new Date().toISOString();
    const docRef = await db.collection('scouting').add({
      coach_id: req.user.uid,
      coach_name: req.user.username,
      player_name: player_name.trim(),
      title: title.trim(),
      template_type: template_type || 'basic',
      content: typeof content === 'string' ? content : JSON.stringify(content),
      created_at: now,
    });

    const report = { id: docRef.id, ...(await docRef.get()).data() };

    // Notify all players
    const playersSnap = await db.collection('users').where('role', '==', 'player').get();
    const batch = db.batch();
    playersSnap.docs.forEach(pDoc => {
      const notifRef = db.collection('notifications').doc(pDoc.id).collection('items').doc();
      batch.set(notifRef, {
        type: 'scouting',
        related_id: docRef.id,
        read_status: false,
        created_at: now,
      });
    });
    await batch.commit();

    res.status(201).json(report);
  } catch (err) {
    console.error('POST /scouting error:', err);
    res.status(500).json({ error: 'Failed to create scouting report' });
  }
});

// PATCH /api/scouting/:id — update report (coach only)
router.patch('/:id', requireCoach, async (req, res) => {
  try {
    const ref = db.collection('scouting').doc(req.params.id);
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ error: 'Report not found' });

    const report = snap.data();
    if (report.coach_id !== req.user.uid) return res.status(403).json({ error: 'Not your report' });

    const { player_name, title, content } = req.body;
    await ref.update({
      player_name: player_name?.trim() || report.player_name,
      title: title?.trim() || report.title,
      content: content
        ? (typeof content === 'string' ? content : JSON.stringify(content))
        : report.content,
    });

    res.json({ success: true });
  } catch (err) {
    console.error('PATCH /scouting/:id error:', err);
    res.status(500).json({ error: 'Failed to update scouting report' });
  }
});

// DELETE /api/scouting/:id (coach only)
router.delete('/:id', requireCoach, async (req, res) => {
  try {
    const ref = db.collection('scouting').doc(req.params.id);
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ error: 'Report not found' });
    if (snap.data().coach_id !== req.user.uid) return res.status(403).json({ error: 'Not your report' });

    await ref.delete();
    res.json({ success: true });
  } catch (err) {
    console.error('DELETE /scouting/:id error:', err);
    res.status(500).json({ error: 'Failed to delete scouting report' });
  }
});

module.exports = router;
