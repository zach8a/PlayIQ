const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { getDb } = require('../database');
const { authenticateToken } = require('./auth');

const router = express.Router();

// ── Upload directory ──────────────────────────────────────────────
const UPLOAD_DIR = path.join(__dirname, '../uploads/playbook');
if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => {
    const safe = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
    cb(null, `${Date.now()}-${safe}`);
  },
});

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

const upload = multer({
  storage,
  limits: { fileSize: 100 * 1024 * 1024 }, // 100MB
  fileFilter: (req, file, cb) => {
    if (ALLOWED_MIME.has(file.mimetype)) return cb(null, true);
    cb(new Error(`File type not allowed: ${file.mimetype}`));
  },
});

// ── Helpers ───────────────────────────────────────────────────────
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

// ── Routes ────────────────────────────────────────────────────────

// GET /api/playbook — list all entries (scoped to player's coach)
router.get('/', authenticateToken, (req, res) => {
  const db = getDb();
  let coachFilter = '';
  if (req.user.role === 'player') {
    const player = db.prepare('SELECT coach_id FROM users WHERE id=?').get(req.user.id);
    if (!player?.coach_id) return res.json([]);
    coachFilter = `AND p.coach_id = ${player.coach_id}`;
  }
  const entries = db.prepare(`
    SELECT p.*, u.username as coach_name
    FROM playbook p JOIN users u ON p.coach_id = u.id
    WHERE 1=1 ${coachFilter}
    ORDER BY p.pinned DESC, p.created_at DESC
  `).all();
  res.json(entries);
});

// GET /api/playbook/file/:id — serve the file inline
// No auth required: browsers can't send Authorization headers for <embed>/<img>/<video> tags.
// The list endpoint still requires auth, so only logged-in users can discover file IDs.
router.get('/file/:id', (req, res) => {
  const db = getDb();
  const entry = db.prepare('SELECT * FROM playbook WHERE id = ?').get(req.params.id);
  if (!entry || !entry.stored_name) return res.status(404).send('Not found');
  const filePath = path.join(UPLOAD_DIR, entry.stored_name);
  if (!fs.existsSync(filePath)) return res.status(404).send('File missing');
  res.setHeader('Content-Type', entry.file_type);
  res.setHeader('Content-Disposition', `inline; filename="${entry.file_name}"`);
  // Allow PDF embedding in iframes/embeds
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.sendFile(filePath);
});

// GET /api/playbook/download/:id — force download (no auth needed for browser download links)
router.get('/download/:id', (req, res) => {
  const db = getDb();
  const entry = db.prepare('SELECT * FROM playbook WHERE id = ?').get(req.params.id);
  if (!entry || !entry.stored_name) return res.status(404).send('Not found');
  const filePath = path.join(UPLOAD_DIR, entry.stored_name);
  if (!fs.existsSync(filePath)) return res.status(404).send('File missing');
  res.download(filePath, entry.file_name);
});

// POST /api/playbook — coach uploads entry
router.post('/', authenticateToken, (req, res) => {
  if (req.user.role !== 'coach') return res.status(403).json({ error: 'Coach access only' });

  upload.single('file')(req, res, (err) => {
    if (err instanceof multer.MulterError) {
      return res.status(400).json({ error: `Upload error: ${err.message}` });
    }
    if (err) return res.status(400).json({ error: err.message });

    const { title, description = '', week_label = '', pinned = '0', play_category = 'General' } = req.body;
    if (!title?.trim()) {
      if (req.file) fs.unlinkSync(req.file.path);
      return res.status(400).json({ error: 'Title is required' });
    }

    const VALID_CATEGORIES = ['Run Plays', 'Pass Plays', '7-on-7 Plays', 'Game Plans', 'General'];
    const safeCategory = VALID_CATEGORIES.includes(play_category) ? play_category : 'General';

    const db = getDb();

    // Entry with or without file
    if (req.file) {
      const cat = fileCategory(req.file.mimetype);
      db.prepare(`
        INSERT INTO playbook (coach_id, title, description, week_label, file_name, stored_name, file_type, file_category, file_size, pinned, play_category)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        req.user.id, title.trim(), description.trim(), week_label.trim(),
        req.file.originalname, req.file.filename,
        req.file.mimetype, cat, req.file.size, pinned === '1' ? 1 : 0, safeCategory
      );
    } else {
      // Text-only entry (no file)
      db.prepare(`
        INSERT INTO playbook (coach_id, title, description, week_label, pinned, play_category)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(req.user.id, title.trim(), description.trim(), week_label.trim(), pinned === '1' ? 1 : 0, safeCategory);
    }

    const entry = db.prepare(`
      SELECT p.*, u.username as coach_name FROM playbook p
      JOIN users u ON p.coach_id = u.id ORDER BY p.id DESC LIMIT 1
    `).get();

    // Notify all players — installs (General) get their own type so badges stay separate
    const notifType = safeCategory === 'General' ? 'install' : 'playbook';
    const players = db.prepare("SELECT id FROM users WHERE role = 'player'").all();
    const inotif = db.prepare('INSERT INTO notifications (user_id, type, related_id) VALUES (?, ?, ?)');
    for (const p of players) {
      inotif.run(p.id, notifType, entry.id);
    }

    res.status(201).json(entry);
  });
});

// DELETE /api/playbook/:id — coach deletes own entry
router.delete('/:id', authenticateToken, (req, res) => {
  if (req.user.role !== 'coach') return res.status(403).json({ error: 'Coach access only' });
  const db = getDb();
  const entry = db.prepare('SELECT * FROM playbook WHERE id = ?').get(req.params.id);
  if (!entry) return res.status(404).json({ error: 'Not found' });
  if (entry.coach_id !== req.user.id) return res.status(403).json({ error: 'Not your entry' });

  // Delete file from disk
  if (entry.stored_name) {
    const filePath = path.join(UPLOAD_DIR, entry.stored_name);
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  }

  db.prepare('DELETE FROM playbook WHERE id = ?').run(req.params.id);
  res.json({ success: true });
});

// POST /api/playbook/views — log playbook view
router.post('/views', authenticateToken, (req, res) => {
  if (req.user.role !== 'player') return res.json({ success: true }); // coaches don't track
  const db = getDb();
  const { playbook_id, duration_seconds } = req.body;
  if (!playbook_id) return res.status(400).json({ error: 'playbook_id required' });
  db.prepare('INSERT INTO playbook_views (user_id, playbook_id, duration_seconds) VALUES (?, ?, ?)')
    .run(req.user.id, playbook_id, Math.max(0, parseInt(duration_seconds) || 0));
  res.json({ success: true });
});

// PATCH /api/playbook/:id/pin — coach toggles pin
router.patch('/:id/pin', authenticateToken, (req, res) => {
  if (req.user.role !== 'coach') return res.status(403).json({ error: 'Coach access only' });
  const db = getDb();
  const entry = db.prepare('SELECT * FROM playbook WHERE id = ?').get(req.params.id);
  if (!entry) return res.status(404).json({ error: 'Not found' });
  if (entry.coach_id !== req.user.id) return res.status(403).json({ error: 'Not your entry' });
  const newPinned = entry.pinned ? 0 : 1;
  db.prepare('UPDATE playbook SET pinned = ? WHERE id = ?').run(newPinned, req.params.id);
  res.json({ success: true, pinned: newPinned });
});

module.exports = { router, formatBytes };
