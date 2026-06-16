// ── Firebase Auth middleware (replaces JWT) ───────────────────────
const { auth, db } = require('../firebase');

async function requireAuth(req, res, next) {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'No token provided' });
  }
  const idToken = header.split('Bearer ')[1];
  try {
    const decoded = await auth.verifyIdToken(idToken);
    // Attach user profile from Firestore
    const snap = await db.collection('users').doc(decoded.uid).get();
    if (!snap.exists) return res.status(401).json({ error: 'User not found' });
    req.user = { uid: decoded.uid, ...snap.data() };
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Invalid token' });
  }
}

function requireCoach(req, res, next) {
  if (req.user?.role !== 'coach') {
    return res.status(403).json({ error: 'Coach access required' });
  }
  next();
}

module.exports = { requireAuth, requireCoach };
