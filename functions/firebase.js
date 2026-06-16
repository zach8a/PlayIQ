// ── Firebase Admin SDK ────────────────────────────────────────────
const admin = require('firebase-admin');

if (!admin.apps.length) {
  admin.initializeApp({
    storageBucket: process.env.FIREBASE_STORAGE_BUCKET || 'playrecall.firebasestorage.app',
  });
}

const db      = admin.firestore();
const auth    = admin.auth();
const storage = admin.storage();
const bucket  = storage.bucket();

module.exports = { admin, db, auth, storage, bucket };
