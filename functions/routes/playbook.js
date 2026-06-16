const express = require('express');
const multer = require('multer');
const { db, bucket } = require('../firebase');
const { requireAuth, requireCoach } = require('../middleware/authMiddleware');

const router = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 100 * 1024 * 1024 }, // 100MB
  fileFilter: (req, file, cb) => {
    const ALLOWED_MIME = new Set([
      'image/jpeg', 'image/jpg', 'image/png', 'image/gif', 'image/webp', 'image/svg+xml',
      'application/pdf',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.ms-powerpoint',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'video/mp4', 'video/quicktime', 'video/webm',
      'text/plain',
    ]);
    if (ALLOWED_MIME.has(file.mimetype)) return cb(null, true);
    cb(new Error(`File type not allowed: ${file.mimetype}`));
  },
});

function fileCategory(mimetype) {
  if (mimetype.startsWith('image/')) return 'image';
  if (mimetype === 'application/pdf') return 'pdf';
  if (mimetype.startsWith('video/')) return 'video';
  if (mimetype.includes('word') || mimetype.includes('presentation') || mimetype.includes('powerpoint')) return 'doc';
  return 'file';
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// GET /api/playbook/file/:id — redirect to Firebase Storage URL (inline)
// No auth required: browsers can't send Authorization headers for <embed>/<img>/<video> tags.
router.get('/file/:id', async (req, res) => {
  try {
    const snap = await db.collection('playbook').doc(req.params.id).get();
    if (!snap.exists || !snap.data().file_url) return res.status(404).send('Not found');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.redirect(snap.data().file_url);
  } catch (err) {
    console.error('GET /playbook/file/:id error:', err);
    res.status(500).send('Server error');
  }
});

// GET /api/playbook/download/:id — force download
// No auth required: browsers can't send Authorization headers for anchor download links.
router.get('/download/:id', async (req, res) => {
  try {
    const snap = await db.collection('playbook').doc(req.params.id).get();
    if (!snap.exists || !snap.data().file_url) return res.status(404).send('Not found');
    const data = snap.data();
    res.setHeader('Content-Disposition', `attachment; filename="${data.file_name || 'download'}"`);
    res.redirect(data.file_url);
  } catch (err) {
    console.error('GET /playbook/download/:id error:', err);
    res.status(500).send('Server error');
  }
});

router.use(requireAuth);

// GET /api/playbook — list all entries (pinned first, then created_at desc)
router.get('/', async (req, res) => {
  try {
    const snap = await db.collection('playbook').orderBy('created_at', 'desc').get();
    let entries = snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));

    // Sort pinned first
    entries.sort((a, b) => {
      const pa = a.pinned ? 1 : 0;
      const pb = b.pinned ? 1 : 0;
      if (pb !== pa) return pb - pa;
      return (b.created_at || '').localeCompare(a.created_at || '');
    });

    res.json(entries);
  } catch (err) {
    console.error('GET /playbook error:', err);
    res.status(500).json({ error: 'Failed to fetch playbook entries' });
  }
});

// POST /api/playbook — coach creates entry (file already uploaded to Storage by client)
router.post('/', requireCoach, async (req, res) => {
    try {
      const { title, description = '', week_label = '', pinned = '0', play_category = 'General',
              file_name = null, file_url = null, file_type = null, file_size = null,
              file_category = null, storage_path = null } = req.body;
      if (!title?.trim()) return res.status(400).json({ error: 'Title is required' });

      const VALID_CATEGORIES = ['Run Plays', 'Pass Plays', '7-on-7 Plays', 'Game Plans', 'General'];
      const safeCategory = VALID_CATEGORIES.includes(play_category) ? play_category : 'General';
      const now = new Date().toISOString();

      const docRef = await db.collection('playbook').add({
        coach_id: req.user.uid,
        coach_name: req.user.username,
        title: title.trim(),
        description: description.trim(),
        week_label: week_label.trim(),
        pinned: pinned === '1' || pinned === true,
        play_category: safeCategory,
        file_name: file_name || null,
        file_url: file_url || null,
        file_type: file_type || null,
        file_category: file_category || null,
        file_size: file_size ? Number(file_size) : null,
        storage_path: storage_path || null,
        created_at: now,
      });

      // Notify all players
      const notifType = safeCategory === 'General' ? 'install' : 'playbook';
      const playersSnap = await db.collection('users').where('role', '==', 'player').get();
      const batch = db.batch();
      playersSnap.docs.forEach(pDoc => {
        const notifRef = db.collection('notifications').doc(pDoc.id).collection('items').doc();
        batch.set(notifRef, { type: notifType, related_id: docRef.id, read_status: false, created_at: now });
      });
      await batch.commit();

      const entry = { id: docRef.id, ...(await docRef.get()).data() };
      res.status(201).json(entry);
    } catch (innerErr) {
      console.error('POST /playbook error:', innerErr);
      res.status(500).json({ error: 'Failed to create playbook entry' });
    }
});

// DELETE /api/playbook/:id — coach deletes own entry
router.delete('/:id', requireCoach, async (req, res) => {
  try {
    const ref = db.collection('playbook').doc(req.params.id);
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ error: 'Not found' });
    if (snap.data().coach_id !== req.user.uid) return res.status(403).json({ error: 'Not your entry' });

    // Delete from Firebase Storage
    const { storage_path, file_url } = snap.data();
    if (storage_path) {
      try { await bucket.file(storage_path).delete(); } catch (e) { console.warn('Storage delete failed:', e.message); }
    } else if (file_url) {
      try {
        const path = file_url.replace(`https://storage.googleapis.com/${bucket.name}/`, '');
        await bucket.file(path).delete();
      } catch (e) { console.warn('Storage delete failed:', e.message); }
    }

    await ref.delete();
    res.json({ success: true });
  } catch (err) {
    console.error('DELETE /playbook/:id error:', err);
    res.status(500).json({ error: 'Failed to delete playbook entry' });
  }
});

// POST /api/playbook/views — player logs view duration
router.post('/views', async (req, res) => {
  try {
    if (req.user.role !== 'player') return res.json({ success: true }); // coaches don't track
    const { playbook_id, duration_seconds } = req.body;
    if (!playbook_id) return res.status(400).json({ error: 'playbook_id required' });

    await db.collection('playbook_views').add({
      user_id: req.user.uid,
      playbook_id,
      duration_seconds: Math.max(0, parseInt(duration_seconds) || 0),
      viewed_at: new Date().toISOString(),
    });
    res.json({ success: true });
  } catch (err) {
    console.error('POST /playbook/views error:', err);
    res.status(500).json({ error: 'Failed to log view' });
  }
});

// PATCH /api/playbook/:id/pin — coach toggles pin
router.patch('/:id/pin', requireCoach, async (req, res) => {
  try {
    const ref = db.collection('playbook').doc(req.params.id);
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ error: 'Not found' });
    if (snap.data().coach_id !== req.user.uid) return res.status(403).json({ error: 'Not your entry' });

    const newPinned = !snap.data().pinned;
    await ref.update({ pinned: newPinned });
    res.json({ success: true, pinned: newPinned });
  } catch (err) {
    console.error('PATCH /playbook/:id/pin error:', err);
    res.status(500).json({ error: 'Failed to toggle pin' });
  }
});

module.exports = router;
