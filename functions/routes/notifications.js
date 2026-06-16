const express = require('express');
const router = express.Router();
const { db } = require('../firebase');
const { requireAuth } = require('../middleware/authMiddleware');

router.use(requireAuth);

// GET /api/notifications — get notifications + unread counts for current user
router.get('/', async (req, res) => {
  try {
    const uid = req.user.uid;
    const snap = await db
      .collection('notifications')
      .doc(uid)
      .collection('items')
      .orderBy('created_at', 'desc')
      .limit(100)
      .get();

    const notifications = snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));

    const byType = {};
    notifications.filter(n => !n.read_status).forEach(n => {
      byType[n.type] = (byType[n.type] || 0) + 1;
    });

    res.json({
      notifications,
      unread: notifications.filter(n => !n.read_status).length,
      byType,
    });
  } catch (err) {
    console.error('GET /notifications error:', err);
    res.status(500).json({ error: 'Failed to fetch notifications' });
  }
});

// PATCH /api/notifications/read-all
router.patch('/read-all', async (req, res) => {
  try {
    const uid = req.user.uid;
    const snap = await db
      .collection('notifications')
      .doc(uid)
      .collection('items')
      .where('read_status', '==', false)
      .get();

    const batch = db.batch();
    snap.docs.forEach(doc => batch.update(doc.ref, { read_status: true }));
    await batch.commit();

    res.json({ success: true });
  } catch (err) {
    console.error('PATCH /notifications/read-all error:', err);
    res.status(500).json({ error: 'Failed to mark all as read' });
  }
});

// PATCH /api/notifications/read-type/:type
router.patch('/read-type/:type', async (req, res) => {
  try {
    const uid = req.user.uid;
    const { type } = req.params;

    const snap = await db
      .collection('notifications')
      .doc(uid)
      .collection('items')
      .where('type', '==', type)
      .where('read_status', '==', false)
      .get();

    const batch = db.batch();
    snap.docs.forEach(doc => batch.update(doc.ref, { read_status: true }));
    await batch.commit();

    res.json({ success: true });
  } catch (err) {
    console.error('PATCH /notifications/read-type error:', err);
    res.status(500).json({ error: 'Failed to mark type as read' });
  }
});

// PATCH /api/notifications/read-quiz/:quizId — mark quiz notification read for current user
router.patch('/read-quiz/:quizId', async (req, res) => {
  try {
    const uid = req.user.uid;
    const { quizId } = req.params;

    // Requires Firestore index: notifications/{uid}/items (type ASC, related_id ASC, read_status ASC)
    const snap = await db
      .collection('notifications')
      .doc(uid)
      .collection('items')
      .where('type', '==', 'quiz')
      .where('related_id', '==', quizId)
      .where('read_status', '==', false)
      .get();

    const batch = db.batch();
    snap.docs.forEach(doc => batch.update(doc.ref, { read_status: true }));
    await batch.commit();

    res.json({ success: true });
  } catch (err) {
    console.error('PATCH /notifications/read-quiz error:', err);
    res.status(500).json({ error: 'Failed to mark quiz notification as read' });
  }
});

// PATCH /api/notifications/:id/read
router.patch('/:id/read', async (req, res) => {
  try {
    const uid = req.user.uid;
    const { id } = req.params;

    const ref = db.collection('notifications').doc(uid).collection('items').doc(id);
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ error: 'Notification not found' });

    await ref.update({ read_status: true });
    res.json({ success: true });
  } catch (err) {
    console.error('PATCH /notifications/:id/read error:', err);
    res.status(500).json({ error: 'Failed to mark notification as read' });
  }
});

module.exports = router;
