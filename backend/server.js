const express = require('express');
const cors = require('cors');
const path = require('path');
const { initializeDatabase } = require('./database');

const app = express();
const PORT = process.env.PORT || 3001;

app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.static(path.join(__dirname, '../frontend'), { etag: false, lastModified: false, setHeaders: (res) => res.setHeader('Cache-Control', 'no-store') }));

app.get('/api/health', (req, res) => res.json({ status: 'ok' }));

initializeDatabase().then(() => {
  const { router: authRouter } = require('./routes/auth');
  app.use('/api/auth', authRouter);
  app.use('/api/plays', require('./routes/plays'));
  app.use('/api/quiz', require('./routes/quiz'));
  app.use('/api/leaderboard', require('./routes/leaderboard'));
  app.use('/api/posts', require('./routes/posts'));
  app.use('/api/assignments', require('./routes/assignments'));
  app.use('/api/playbook', require('./routes/playbook').router);
  app.use('/api/notifications', require('./routes/notifications'));
  app.use('/api/scouting', require('./routes/scouting'));
  app.use('/api/config', require('./routes/config'));
  app.use('/api/engagement', require('./routes/engagement'));
  app.use('/api/flashcards', require('./routes/flashcards'));

  app.get('*', (req, res) => res.sendFile(path.join(__dirname, '../frontend/index.html')));

  app.listen(PORT, () => {
    console.log(`\n🏈 PlayIQ Server → http://localhost:${PORT}\n`);
  });
}).catch(err => { console.error('DB init failed:', err); process.exit(1); });
