// ── PlayIQ Firebase Functions entry point ─────────────────────────
const functions = require('firebase-functions');
const express   = require('express');
const cors      = require('cors');
const path      = require('path');

const app = express();

app.use(cors({ origin: true }));
app.use(express.json());

// ── Health check ──────────────────────────────────────────────────
app.get('/api/health', (req, res) => res.json({ status: 'ok' }));

// ── Routes ────────────────────────────────────────────────────────
app.use('/api/auth',          require('./routes/auth'));
app.use('/api/plays',         require('./routes/plays'));
app.use('/api/quiz',          require('./routes/quiz'));
app.use('/api/leaderboard',   require('./routes/leaderboard'));
app.use('/api/posts',         require('./routes/posts'));
app.use('/api/assignments',   require('./routes/assignments'));
app.use('/api/playbook',      require('./routes/playbook'));
app.use('/api/notifications', require('./routes/notifications'));
app.use('/api/scouting',      require('./routes/scouting'));
app.use('/api/config',        require('./routes/config'));
app.use('/api/engagement',    require('./routes/engagement'));

// ── Export as Firebase HTTPS function (public — auth handled by Express middleware) ──
const { onRequest } = require('firebase-functions/v2/https');
exports.api = onRequest({ invoker: 'public', timeoutSeconds: 120, memory: '512MiB' }, app);
