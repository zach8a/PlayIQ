const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { getDb } = require('../database');

const router = express.Router();
const JWT_SECRET = process.env.JWT_SECRET || 'playiq-secret-key-2024';

function authenticateToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'Access denied' });
  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) return res.status(401).json({ error: 'Invalid token' });
    req.user = user;
    next();
  });
}

// POST /api/auth/login
router.post('/login', (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) return res.status(400).json({ error: 'Username and password required' });

  const db = getDb();
  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
  if (!user) return res.status(401).json({ error: 'Invalid credentials' });

  if (!bcrypt.compareSync(password, user.password)) return res.status(401).json({ error: 'Invalid credentials' });

  const token = jwt.sign(
    { id: user.id, username: user.username, role: user.role },
    JWT_SECRET,
    { expiresIn: '24h' }
  );

  res.json({ token, user: { id: user.id, username: user.username, role: user.role } });
});

// POST /api/auth/register
router.post('/register', async (req, res) => {
  const { username, password, role, coach_code, position, jersey_number } = req.body;
  if (!username?.trim() || !password || !role) {
    return res.status(400).json({ error: 'Username, password, and role are required.' });
  }
  if (!['coach', 'player'].includes(role)) {
    return res.status(400).json({ error: 'Role must be coach or player.' });
  }
  if (role === 'player' && !coach_code) {
    return res.status(400).json({ error: 'Players must provide a coach code.' });
  }
  const db = getDb();

  const existing = db.prepare('SELECT id FROM users WHERE username=?').get(username.trim());
  if (existing) return res.status(409).json({ error: 'Username already taken.' });

  let coachId = null;
  if (role === 'player') {
    const coach = db.prepare("SELECT id FROM users WHERE team_code=? AND role='coach'").get(coach_code.trim().toUpperCase());
    if (!coach) return res.status(404).json({ error: 'Invalid coach code. Ask your coach for their team code.' });
    coachId = coach.id;
  }

  let teamCode = null;
  if (role === 'coach') {
    let exists;
    do {
      teamCode = Math.random().toString(36).substring(2,8).toUpperCase();
      exists = db.prepare('SELECT id FROM users WHERE team_code=?').get(teamCode);
    } while(exists);
  }

  const hashed = await bcrypt.hash(password, 10);
  const newId = db.prepare(
    'INSERT INTO users (username, password, role, team_code, coach_id, position, jersey_number) VALUES (?,?,?,?,?,?,?)'
  ).runGetId(username.trim(), hashed, role, teamCode, coachId, position || null, jersey_number || null);

  const user = { id: newId, username: username.trim(), role, team_code: teamCode, coach_id: coachId };
  const token = jwt.sign({ id: user.id, username: user.username, role: user.role }, JWT_SECRET, { expiresIn: '24h' });
  res.status(201).json({ token, user });
});

// GET /api/auth/validate-code/:code — check if a coach code is valid
router.get('/validate-code/:code', (req, res) => {
  const db = getDb();
  const coach = db.prepare("SELECT id, username FROM users WHERE team_code=? AND role='coach'").get(req.params.code.trim().toUpperCase());
  if (!coach) return res.status(404).json({ error: 'Invalid code' });
  res.json({ valid: true, coach_name: coach.username });
});

// GET /api/auth/me/team-code — coach fetches their own team code
router.get('/me/team-code', authenticateToken, (req, res) => {
  const db = getDb();
  const user = db.prepare('SELECT team_code, coach_id FROM users WHERE id=?').get(req.user.id);
  res.json({ team_code: user.team_code, coach_id: user.coach_id });
});

// GET /api/auth/me
router.get('/me', authenticateToken, (req, res) => {
  const db = getDb();
  const user = db.prepare('SELECT id, username, role, position, jersey_number, created_at FROM users WHERE id = ?').get(req.user.id);
  if (!user) return res.status(404).json({ error: 'User not found' });
  res.json(user);
});

// GET /api/auth/users (coach only) — returns players on this coach's team
router.get('/users', authenticateToken, (req, res) => {
  if (req.user.role !== 'coach') return res.status(403).json({ error: 'Coach access only' });
  const db = getDb();
  const users = db.prepare("SELECT id, username, role, position, jersey_number, created_at FROM users WHERE role = 'player' AND coach_id = ? ORDER BY username").all(req.user.id);
  res.json(users);
});

module.exports = { router, authenticateToken, JWT_SECRET };
