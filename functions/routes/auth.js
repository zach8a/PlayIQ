// ── Auth routes (Firebase) ─────────────────────────────────────
const express = require('express');
const { db, auth } = require('../firebase');
const { requireAuth, requireCoach } = require('../middleware/authMiddleware');

const router = express.Router();

// POST /api/auth/register
// Called after Firebase Auth creates the user on the frontend.
// Body: { idToken, username, role, position?, jersey_number? }
router.post('/register', async (req, res) => {
  const { idToken, username, role, position, jersey_number } = req.body;
  if (!idToken || !username || !role) {
    return res.status(400).json({ error: 'idToken, username, and role are required' });
  }
  if (!['coach', 'player'].includes(role)) {
    return res.status(400).json({ error: 'Role must be coach or player' });
  }

  try {
    const decoded = await auth.verifyIdToken(idToken);
    const uid = decoded.uid;

    // Prevent duplicate usernames
    const existing = await db.collection('users')
      .where('username', '==', username).limit(1).get();
    if (!existing.empty) {
      return res.status(409).json({ error: 'Username already taken' });
    }

    const profile = {
      uid,
      username,
      role,
      position: position || null,
      jersey_number: jersey_number || null,
      created_at: new Date().toISOString(),
    };

    await db.collection('users').doc(uid).set(profile);
    res.status(201).json({ user: profile });
  } catch (err) {
    console.error('Register error:', err);
    res.status(401).json({ error: 'Invalid token or registration failed' });
  }
});

// GET /api/auth/me
router.get('/me', requireAuth, (req, res) => {
  res.json(req.user);
});

// GET /api/auth/users  — returns all players (coach only)
router.get('/users', requireAuth, requireCoach, async (req, res) => {
  try {
    const snap = await db.collection('users')
      .where('role', '==', 'player')
      .orderBy('username')
      .get();
    const users = snap.docs.map(d => d.data());
    res.json(users);
  } catch (err) {
    console.error('List users error:', err);
    res.status(500).json({ error: 'Failed to list users' });
  }
});

// PATCH /api/auth/profile
router.patch('/profile', requireAuth, async (req, res) => {
  const { position, jersey_number } = req.body;
  const updates = {};
  if (position !== undefined) updates.position = position;
  if (jersey_number !== undefined) updates.jersey_number = jersey_number;

  try {
    await db.collection('users').doc(req.user.uid).update(updates);
    res.json({ success: true, ...updates });
  } catch (err) {
    console.error('Profile update error:', err);
    res.status(500).json({ error: 'Failed to update profile' });
  }
});

module.exports = router;
