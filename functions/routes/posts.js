const express = require('express');
const multer = require('multer');
const { db, bucket } = require('../firebase');
const { requireAuth, requireCoach } = require('../middleware/authMiddleware');

const router = express.Router();

const postUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 },
});

function getFileCategory(mimetype) {
  if (mimetype.startsWith('image/')) return 'image';
  if (mimetype === 'application/pdf') return 'pdf';
  if (mimetype.startsWith('video/')) return 'video';
  return 'doc';
}

async function uploadToStorage(buffer, mimetype, originalname, storagePath) {
  const fileRef = bucket.file(storagePath);
  await fileRef.save(buffer, { metadata: { contentType: mimetype } });
  await fileRef.makePublic();
  return `https://storage.googleapis.com/${bucket.name}/${storagePath}`;
}

async function getPostWithLikes(doc, currentUid) {
  const postId = doc.id;
  const data = doc.data();

  // Get like count and whether current user liked
  const [likeCountSnap, userLikeSnap] = await Promise.all([
    db.collection('posts').doc(postId).collection('likes').get(),
    db.collection('posts').doc(postId).collection('likes').doc(currentUid).get(),
  ]);

  return {
    id: postId,
    ...data,
    like_count: likeCountSnap.size,
    user_liked: userLikeSnap.exists ? 1 : 0,
  };
}

// GET /api/posts/file/:id — redirect to Firebase Storage URL
// No auth required: browsers can't send Authorization headers for <img>/<embed>/<video> tags.
router.get('/file/:id', async (req, res) => {
  try {
    const snap = await db.collection('posts').doc(req.params.id).get();
    if (!snap.exists || !snap.data().file_url) return res.status(404).json({ error: 'No file' });
    res.redirect(snap.data().file_url);
  } catch (err) {
    console.error('GET /posts/file/:id error:', err);
    res.status(500).json({ error: 'Failed to get file' });
  }
});

router.use(requireAuth);

// GET /api/posts — list posts
router.get('/', async (req, res) => {
  try {
    const uid = req.user.uid;
    const isPlayer = req.user.role === 'player';

    // Fetch all posts ordered by pinned desc, then created_at desc (JS sort after fetch)
    const snap = await db.collection('posts').orderBy('created_at', 'desc').limit(50).get();

    let docs = snap.docs;

    // Filter for players: audience_type === 'all' OR audience_uids contains uid
    if (isPlayer) {
      docs = docs.filter(doc => {
        const d = doc.data();
        return d.audience_type === 'all' || !d.audience_type ||
          (Array.isArray(d.audience_uids) && d.audience_uids.includes(uid));
      });
    }

    // Sort pinned first, then by created_at desc
    docs.sort((a, b) => {
      const pa = a.data().pinned ? 1 : 0;
      const pb = b.data().pinned ? 1 : 0;
      if (pb !== pa) return pb - pa;
      return (b.data().created_at || '').localeCompare(a.data().created_at || '');
    });

    const posts = await Promise.all(docs.map(doc => getPostWithLikes(doc, uid)));
    res.json(posts);
  } catch (err) {
    console.error('GET /posts error:', err);
    res.status(500).json({ error: 'Failed to fetch posts' });
  }
});

// (Moved above requireAuth — see above)

// GET /api/posts/:id — single post
router.get('/:id', async (req, res) => {
  try {
    const snap = await db.collection('posts').doc(req.params.id).get();
    if (!snap.exists) return res.status(404).json({ error: 'Post not found' });
    const post = await getPostWithLikes(snap, req.user.uid);
    res.json(post);
  } catch (err) {
    console.error('GET /posts/:id error:', err);
    res.status(500).json({ error: 'Failed to fetch post' });
  }
});

// POST /api/posts — coach creates post (file already uploaded to Storage by client)
router.post('/', requireCoach, async (req, res) => {
  try {
      const { title, content, pinned = '0', audience_type = 'all', player_ids: rawIds,
              file_name = null, file_url = null, file_type = null, file_size = null, file_category = null } = req.body;
      if (!title?.trim() || !content?.trim()) {
        return res.status(400).json({ error: 'Title and content required' });
      }

      // Parse player_ids
      let playerIds = Array.isArray(rawIds) ? rawIds : [];
      if (typeof rawIds === 'string') {
        try { playerIds = JSON.parse(rawIds); } catch (e) { playerIds = [rawIds]; }
      }
      playerIds = playerIds.filter(Boolean);

      const aud = audience_type || 'all';
      const now = new Date().toISOString();

      // Determine audience_uids for specific targeting
      let audience_uids = [];
      if (aud !== 'all' && playerIds.length > 0) {
        audience_uids = playerIds;
      }

      const docRef = await db.collection('posts').add({
        coach_id: req.user.uid,
        coach_name: req.user.username,
        title: title.trim(),
        content: content.trim(),
        pinned: pinned === '1' || pinned === true,
        audience_type: aud,
        audience_uids,
        file_name,
        file_url,
        file_type,
        file_category,
        file_size,
        created_at: now,
      });

      // Notify targeted players
      const playersSnap = await db.collection('users').where('role', '==', 'player').get();
      const toNotify = aud === 'all'
        ? playersSnap.docs.map(d => d.id)
        : playersSnap.docs.map(d => d.id).filter(uid => playerIds.includes(uid));

      const batch = db.batch();
      toNotify.forEach(pUid => {
        const notifRef = db.collection('notifications').doc(pUid).collection('items').doc();
        batch.set(notifRef, { type: 'post', related_id: docRef.id, read_status: false, created_at: now });
      });
      await batch.commit();

      const created = { id: docRef.id, ...(await docRef.get()).data(), like_count: 0, user_liked: 0 };
      res.status(201).json(created);
  } catch (err) {
    console.error('POST /posts error:', err);
    res.status(500).json({ error: 'Failed to create post' });
  }
});

// DELETE /api/posts/:id
router.delete('/:id', requireCoach, async (req, res) => {
  try {
    const ref = db.collection('posts').doc(req.params.id);
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ error: 'Post not found' });
    if (snap.data().coach_id !== req.user.uid) return res.status(403).json({ error: 'Not your post' });

    // Delete file from Firebase Storage if present
    const data = snap.data();
    if (data.file_url) {
      try {
        const storagePath = data.file_url.replace(`https://storage.googleapis.com/${bucket.name}/`, '');
        await bucket.file(storagePath).delete();
      } catch (e) {
        console.warn('Failed to delete storage file:', e.message);
      }
    }

    // Delete likes subcollection
    const likesSnap = await ref.collection('likes').get();
    const batch = db.batch();
    likesSnap.docs.forEach(d => batch.delete(d.ref));
    batch.delete(ref);
    await batch.commit();

    res.json({ success: true });
  } catch (err) {
    console.error('DELETE /posts/:id error:', err);
    res.status(500).json({ error: 'Failed to delete post' });
  }
});

// POST /api/posts/:id/like — player toggles like
router.post('/:id/like', async (req, res) => {
  try {
    if (req.user.role !== 'player') return res.status(403).json({ error: 'Players only' });
    const uid = req.user.uid;
    const postRef = db.collection('posts').doc(req.params.id);
    const likeRef = postRef.collection('likes').doc(uid);

    const existing = await likeRef.get();
    if (existing.exists) {
      await likeRef.delete();
    } else {
      await likeRef.set({ username: req.user.username, created_at: new Date().toISOString() });
    }

    const countSnap = await postRef.collection('likes').get();
    res.json({ liked: !existing.exists, like_count: countSnap.size });
  } catch (err) {
    console.error('POST /posts/:id/like error:', err);
    res.status(500).json({ error: 'Failed to toggle like' });
  }
});

// GET /api/posts/:id/likes — coach sees who liked
router.get('/:id/likes', requireCoach, async (req, res) => {
  try {
    const snap = await db.collection('posts').doc(req.params.id).collection('likes').orderBy('created_at', 'desc').get();
    const likers = snap.docs.map(doc => ({ username: doc.data().username, created_at: doc.data().created_at }));
    res.json(likers);
  } catch (err) {
    console.error('GET /posts/:id/likes error:', err);
    res.status(500).json({ error: 'Failed to fetch likes' });
  }
});

// PATCH /api/posts/:id — coach edits title/content
router.patch('/:id', requireCoach, async (req, res) => {
  try {
    const ref = db.collection('posts').doc(req.params.id);
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ error: 'Post not found' });
    if (snap.data().coach_id !== req.user.uid) return res.status(403).json({ error: 'Not your post' });

    const { title, content } = req.body;
    if (!title || !content) return res.status(400).json({ error: 'Title and content required' });

    await ref.update({ title: title.trim(), content: content.trim() });
    res.json({ success: true });
  } catch (err) {
    console.error('PATCH /posts/:id error:', err);
    res.status(500).json({ error: 'Failed to update post' });
  }
});

// PATCH /api/posts/:id/pin — coach toggles pin
router.patch('/:id/pin', requireCoach, async (req, res) => {
  try {
    const ref = db.collection('posts').doc(req.params.id);
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ error: 'Post not found' });
    if (snap.data().coach_id !== req.user.uid) return res.status(403).json({ error: 'Not your post' });

    const newPinned = !snap.data().pinned;
    await ref.update({ pinned: newPinned });
    res.json({ success: true, pinned: newPinned });
  } catch (err) {
    console.error('PATCH /posts/:id/pin error:', err);
    res.status(500).json({ error: 'Failed to toggle pin' });
  }
});

module.exports = router;
