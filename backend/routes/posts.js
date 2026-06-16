const express = require('express');
const multer  = require('multer');
const path    = require('path');
const fs      = require('fs');
const { getDb } = require('../database');
const { authenticateToken } = require('./auth');

const router = express.Router();

// ── File upload for posts ─────────────────────────────────────────
const POST_FILES_DIR = path.join(__dirname, '../uploads/post-files');
if (!fs.existsSync(POST_FILES_DIR)) fs.mkdirSync(POST_FILES_DIR, { recursive: true });

const postUpload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, POST_FILES_DIR),
    filename: (req, file, cb) => {
      const safe = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
      cb(null, `post-${Date.now()}-${safe}`);
    },
  }),
  limits: { fileSize: 50 * 1024 * 1024 },
});

function getFileCategory(mimetype) {
  if (mimetype.startsWith('image/')) return 'image';
  if (mimetype === 'application/pdf') return 'pdf';
  if (mimetype.startsWith('video/')) return 'video';
  return 'doc';
}

// GET /api/posts
router.get('/', authenticateToken, (req, res) => {
  const db = getDb();
  const uid = req.user.id;
  const isPlayer = req.user.role === 'player';

  let coachFilter = '';
  if (isPlayer) {
    const player = db.prepare('SELECT coach_id FROM users WHERE id=?').get(uid);
    const coachId = player?.coach_id;
    if (!coachId) return res.json([]);
    coachFilter = `AND p.coach_id = ${coachId}`;
  }

  const audienceClause = isPlayer
    ? `AND (p.audience_type = 'all' OR p.audience_type IS NULL OR p.id IN (SELECT post_id FROM post_audience WHERE player_id = ${uid}))`
    : '';

  const posts = db.prepare(`
    SELECT p.*, u.username as coach_name,
      (SELECT COUNT(*) FROM likes WHERE post_id = p.id) as like_count,
      (SELECT COUNT(*) FROM likes WHERE post_id = p.id AND user_id = ?) as user_liked,
      (SELECT GROUP_CONCAT(u2.username, ', ') FROM post_audience pa JOIN users u2 ON pa.player_id = u2.id WHERE pa.post_id = p.id) as audience_names
    FROM posts p JOIN users u ON p.coach_id = u.id
    WHERE 1=1 ${coachFilter} ${audienceClause}
    ORDER BY p.pinned DESC, p.created_at DESC
    LIMIT 50
  `).all(uid);
  res.json(posts);
});

// GET /api/posts/file/:id — serve attached file
// MUST be before /:id to avoid Express matching "file" as the id param
router.get('/file/:id', authenticateToken, (req, res) => {
  const db = getDb();
  const post = db.prepare('SELECT * FROM posts WHERE id = ?').get(req.params.id);
  if (!post || !post.stored_name) return res.status(404).json({ error: 'No file' });
  const fp = path.join(POST_FILES_DIR, post.stored_name);
  if (!fs.existsSync(fp)) return res.status(404).json({ error: 'File not found' });
  res.setHeader('Content-Type', post.file_type || 'application/octet-stream');
  res.setHeader('Content-Disposition', `inline; filename="${post.file_name}"`);
  res.sendFile(fp);
});

// GET /api/posts/:id
router.get('/:id', authenticateToken, (req, res) => {
  const db = getDb();
  const post = db.prepare(`
    SELECT p.*, u.username as coach_name,
      (SELECT COUNT(*) FROM likes WHERE post_id = p.id) as like_count,
      (SELECT COUNT(*) FROM likes WHERE post_id = p.id AND user_id = ?) as user_liked
    FROM posts p JOIN users u ON p.coach_id = u.id
    WHERE p.id = ?
  `).get(req.user.id, req.params.id);
  if (!post) return res.status(404).json({ error: 'Post not found' });
  res.json(post);
});

// POST /api/posts — coach only, supports multipart (file optional)
router.post('/', authenticateToken, (req, res) => {
  if (req.user.role !== 'coach') return res.status(403).json({ error: 'Coach access only' });

  postUpload.single('file')(req, res, (err) => {
    if (err) return res.status(400).json({ error: err.message });

    const db = getDb();
    const { title, content, pinned = 0, audience_type = 'all', player_ids: rawIds, audience_positions: rawPositions } = req.body;
    if (!title?.trim() || !content?.trim()) return res.status(400).json({ error: 'Title and content required' });

    // Parse player_ids (sent as JSON string in FormData)
    let playerIds = [];
    if (rawIds) {
      try { playerIds = JSON.parse(rawIds); } catch(e) { playerIds = Array.isArray(rawIds) ? rawIds : [rawIds]; }
      playerIds = playerIds.map(Number).filter(Boolean);
    }

    let file_name = null, stored_name = null, file_type = null, file_category = null, file_size = null;
    if (req.file) {
      file_name = req.file.originalname;
      stored_name = req.file.filename;
      file_type = req.file.mimetype;
      file_category = getFileCategory(req.file.mimetype);
      file_size = req.file.size;
    }

    let audiencePositions = null;
    if (rawPositions) {
      try { audiencePositions = JSON.stringify(JSON.parse(rawPositions)); } catch(e) { audiencePositions = null; }
    }

    const aud = audience_type || 'all';
    const postId = db.prepare(
      'INSERT INTO posts (coach_id, title, content, pinned, audience_type, audience_positions, file_name, stored_name, file_type, file_category, file_size) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).runGetId(req.user.id, title.trim(), content.trim(), Number(pinned) === 1 ? 1 : 0, aud, audiencePositions, file_name, stored_name, file_type, file_category, file_size);

    // Store specific audience entries
    if (aud !== 'all' && playerIds.length) {
      const iAud = db.prepare('INSERT INTO post_audience (post_id, player_id) VALUES (?, ?)');
      for (const pid of playerIds) iAud.run(postId, pid);
    }

    // Notify targeted players only
    const allPlayers = db.prepare("SELECT id FROM users WHERE role = 'player'").all();
    const toNotify = aud === 'all' ? allPlayers : allPlayers.filter(p => playerIds.includes(p.id));
    const iNotif = db.prepare('INSERT INTO notifications (user_id, type, related_id) VALUES (?, ?, ?)');
    for (const p of toNotify) iNotif.run(p.id, 'post', postId);

    const post = db.prepare(`
      SELECT p.*, u.username as coach_name, 0 as like_count, 0 as user_liked
      FROM posts p JOIN users u ON p.coach_id = u.id WHERE p.id = ?
    `).get(postId);
    res.status(201).json(post);
  });
});

// DELETE /api/posts/:id
router.delete('/:id', authenticateToken, (req, res) => {
  if (req.user.role !== 'coach') return res.status(403).json({ error: 'Coach access only' });
  const db = getDb();
  const post = db.prepare('SELECT * FROM posts WHERE id = ?').get(req.params.id);
  if (!post) return res.status(404).json({ error: 'Post not found' });
  if (post.coach_id !== req.user.id) return res.status(403).json({ error: 'Not your post' });

  if (post.stored_name) {
    const fp = path.join(POST_FILES_DIR, post.stored_name);
    if (fs.existsSync(fp)) fs.unlinkSync(fp);
  }
  db.prepare('DELETE FROM notifications WHERE type = ? AND related_id = ?').run('post', req.params.id);
  db.prepare('DELETE FROM likes WHERE post_id = ?').run(req.params.id);
  db.prepare('DELETE FROM posts WHERE id = ?').run(req.params.id);
  res.json({ success: true });
});

// POST /api/posts/:id/like — toggle like (player only)
router.post('/:id/like', authenticateToken, (req, res) => {
  if (req.user.role !== 'player') return res.status(403).json({ error: 'Players only' });
  const db = getDb();
  const existing = db.prepare('SELECT id FROM likes WHERE user_id = ? AND post_id = ?').get(req.user.id, req.params.id);
  if (existing) {
    db.prepare('DELETE FROM likes WHERE user_id = ? AND post_id = ?').run(req.user.id, req.params.id);
  } else {
    db.prepare('INSERT INTO likes (user_id, post_id) VALUES (?, ?)').run(req.user.id, req.params.id);
  }
  const count = db.prepare('SELECT COUNT(*) as c FROM likes WHERE post_id = ?').get(req.params.id);
  res.json({ liked: !existing, like_count: count.c });
});

// GET /api/posts/:id/likes — who liked (coach view)
router.get('/:id/likes', authenticateToken, (req, res) => {
  if (req.user.role !== 'coach') return res.status(403).json({ error: 'Coach access only' });
  const db = getDb();
  const likers = db.prepare(`
    SELECT u.username, l.created_at
    FROM likes l JOIN users u ON l.user_id = u.id
    WHERE l.post_id = ? ORDER BY l.created_at DESC
  `).all(req.params.id);
  res.json(likers);
});

// PATCH /api/posts/:id — coach edits title/content
router.patch('/:id', authenticateToken, (req, res) => {
  if (req.user.role !== 'coach') return res.status(403).json({ error: 'Coach access only' });
  const db = getDb();
  const post = db.prepare('SELECT * FROM posts WHERE id = ?').get(req.params.id);
  if (!post) return res.status(404).json({ error: 'Post not found' });
  if (post.coach_id !== req.user.id) return res.status(403).json({ error: 'Not your post' });
  const { title, content } = req.body;
  if (!title || !content) return res.status(400).json({ error: 'Title and content required' });
  db.prepare('UPDATE posts SET title = ?, content = ? WHERE id = ?').run(title.trim(), content.trim(), req.params.id);
  res.json({ success: true });
});

// PATCH /api/posts/:id/pin — coach toggles pin
router.patch('/:id/pin', authenticateToken, (req, res) => {
  if (req.user.role !== 'coach') return res.status(403).json({ error: 'Coach access only' });
  const db = getDb();
  const post = db.prepare('SELECT * FROM posts WHERE id = ?').get(req.params.id);
  if (!post) return res.status(404).json({ error: 'Post not found' });
  if (post.coach_id !== req.user.id) return res.status(403).json({ error: 'Not your post' });
  const newPinned = post.pinned ? 0 : 1;
  db.prepare('UPDATE posts SET pinned = ? WHERE id = ?').run(newPinned, req.params.id);
  res.json({ success: true, pinned: newPinned });
});

module.exports = router;
