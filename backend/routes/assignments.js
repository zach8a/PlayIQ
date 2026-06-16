const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { getDb } = require('../database');
const { authenticateToken } = require('./auth');

const router = express.Router();

// ── Reference Image Upload ────────────────────────────────────────
const REF_IMG_DIR = path.join(__dirname, '../uploads/ref-images');
if (!fs.existsSync(REF_IMG_DIR)) fs.mkdirSync(REF_IMG_DIR, { recursive: true });

const refImgUpload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, REF_IMG_DIR),
    filename: (req, file, cb) => {
      const safe = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
      cb(null, `ref-${Date.now()}-${safe}`);
    },
  }),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith('image/')) return cb(null, true);
    cb(new Error('Images only'));
  },
});

// POST /api/assignments/ref-image — coach uploads reference image for a question
router.post('/ref-image', authenticateToken, (req, res) => {
  if (req.user.role !== 'coach') return res.status(403).json({ error: 'Coach access only' });
  refImgUpload.single('image')(req, res, (err) => {
    if (err) return res.status(400).json({ error: err.message });
    if (!req.file) return res.status(400).json({ error: 'No image uploaded' });
    res.json({ stored_name: req.file.filename });
  });
});

// GET /api/assignments/ref-image/:name — serve (no auth — used in <img> tags)
router.get('/ref-image/:name', (req, res) => {
  const fp = path.join(REF_IMG_DIR, req.params.name);
  if (!fs.existsSync(fp)) return res.status(404).send('Not found');
  res.sendFile(fp);
});

// ── Extra coach endpoints ─────────────────────────────────────────

// GET /api/assignments/players — all players list (for quiz assignment UI)
router.get('/players', authenticateToken, (req, res) => {
  if (req.user.role !== 'coach') return res.status(403).json({ error: 'Coach access only' });
  const db = getDb();
  const players = db.prepare("SELECT id, username, position FROM users WHERE role = 'player' ORDER BY username").all();
  res.json(players);
});

// GET /api/assignments/understanding — question-level correctness breakdown
router.get('/understanding', authenticateToken, (req, res) => {
  if (req.user.role !== 'coach') return res.status(403).json({ error: 'Coach access only' });
  const db = getDb();
  const overall = db.prepare(`
    SELECT COUNT(*) as total_answers,
      SUM(sa.is_correct) as correct_answers,
      ROUND(AVG(sa.is_correct) * 100, 1) as overall_pct
    FROM submission_answers sa
    JOIN quiz_questions qq ON sa.question_id = qq.id
    JOIN quizzes q ON qq.quiz_id = q.id
    WHERE q.coach_id = ?
  `).get(req.user.id);
  const questions = db.prepare(`
    SELECT qq.id, qq.question, qq.question_type,
      COUNT(sa.id) as attempts,
      SUM(sa.is_correct) as correct,
      ROUND(AVG(sa.is_correct) * 100, 1) as pct_correct,
      q.title as quiz_title
    FROM submission_answers sa
    JOIN quiz_questions qq ON sa.question_id = qq.id
    JOIN quizzes q ON qq.quiz_id = q.id
    WHERE q.coach_id = ? AND qq.question_type != 'draw_play'
    GROUP BY qq.id HAVING attempts >= 1
    ORDER BY pct_correct ASC LIMIT 20
  `).all(req.user.id);
  res.json({ overall, questions });
});

// GET /api/assignments/needs-help — players with incomplete quizzes
router.get('/needs-help', authenticateToken, (req, res) => {
  if (req.user.role !== 'coach') return res.status(403).json({ error: 'Coach access only' });
  const db = getDb();
  const data = db.prepare(`
    SELECT u.id, u.username,
      COUNT(DISTINCT q.id) as total_assigned,
      COUNT(DISTINCT s.id) as completed,
      COUNT(DISTINCT q.id) - COUNT(DISTINCT s.id) as pending
    FROM users u
    JOIN assignments a ON (a.player_id IS NULL OR a.player_id = u.id)
    JOIN quizzes q ON q.id = a.quiz_id AND q.coach_id = ?
    LEFT JOIN submissions s ON s.quiz_id = q.id AND s.player_id = u.id
    WHERE u.role = 'player'
    GROUP BY u.id HAVING pending > 0
    ORDER BY pending DESC
  `).all(req.user.id);
  res.json(data);
});

// ── Quizzes ───────────────────────────────────────────────────────

// GET /api/assignments/quizzes — coach: all their quizzes; player: assigned quizzes
router.get('/quizzes', authenticateToken, (req, res) => {
  const db = getDb();
  if (req.user.role === 'coach') {
    const quizzes = db.prepare(`
      SELECT q.*,
        (SELECT COUNT(*) FROM quiz_questions WHERE quiz_id = q.id) as question_count,
        (SELECT COUNT(DISTINCT s.player_id) FROM submissions s WHERE s.quiz_id = q.id) as submissions_count,
        (SELECT COUNT(DISTINCT u.id) FROM users u WHERE u.role = 'player') as total_players
      FROM quizzes q WHERE q.coach_id = ? ORDER BY q.created_at DESC
    `).all(req.user.id);
    return res.json(quizzes);
  }

  // Player: get quizzes assigned to them, scoped to their coach
  const playerRow = db.prepare('SELECT coach_id FROM users WHERE id=?').get(req.user.id);
  const playerCoachId = playerRow?.coach_id;
  const quizzes = db.prepare(`
    SELECT DISTINCT q.*,
      u.username as coach_name,
      (SELECT COUNT(*) FROM quiz_questions WHERE quiz_id = q.id) as question_count,
      (SELECT id FROM submissions WHERE quiz_id = q.id AND player_id = ?) as submission_id,
      (SELECT percentage FROM submissions WHERE quiz_id = q.id AND player_id = ?) as my_score,
      (SELECT COUNT(*) FROM submissions WHERE quiz_id = q.id AND player_id = ?) as attempt_count,
      (SELECT COUNT(*) FROM submission_answers sa
       JOIN submissions s ON sa.submission_id = s.id
       WHERE s.quiz_id = q.id AND s.player_id = ? AND sa.manual_grade IS NULL
         AND sa.selected_answer IN ('MANUAL')) as pending_manual
    FROM quizzes q
    JOIN assignments a ON a.quiz_id = q.id
    JOIN users u ON q.coach_id = u.id
    WHERE (a.player_id IS NULL OR a.player_id = ?)
      ${playerCoachId ? `AND q.coach_id = ${playerCoachId}` : ''}
    ORDER BY q.created_at DESC
  `).all(req.user.id, req.user.id, req.user.id, req.user.id, req.user.id);
  res.json(quizzes);
});

// GET /api/assignments/quizzes/:id — quiz detail with questions
router.get('/quizzes/:id', authenticateToken, (req, res) => {
  const db = getDb();
  const quiz = db.prepare(`
    SELECT q.*, u.username as coach_name
    FROM quizzes q JOIN users u ON q.coach_id = u.id WHERE q.id = ?
  `).get(req.params.id);
  if (!quiz) return res.status(404).json({ error: 'Quiz not found' });

  const questions = db.prepare('SELECT * FROM quiz_questions WHERE quiz_id = ? ORDER BY id').all(req.params.id);

  // Check if player already submitted
  let submission = null;
  if (req.user.role === 'player') {
    submission = db.prepare('SELECT * FROM submissions WHERE quiz_id = ? AND player_id = ?').get(req.params.id, req.user.id);
  }

  res.json({ quiz, questions, submission });
});

// POST /api/assignments/quizzes — coach creates quiz
router.post('/quizzes', authenticateToken, (req, res) => {
  if (req.user.role !== 'coach') return res.status(403).json({ error: 'Coach access only' });
  const db = getDb();
  const { title, description, due_date, questions = [], assign_to = 'all', max_attempts = 1 } = req.body;

  if (!title?.trim()) return res.status(400).json({ error: 'Quiz title required' });
  if (!questions.length) return res.status(400).json({ error: 'At least one question required' });

  for (const q of questions) {
    if (!q.question?.trim()) return res.status(400).json({ error: 'All questions must have text' });
    if (q.question_type === 'draw_play' || q.question_type === 'free_response') continue; // no options needed
    if (!['A','B','C','D'].includes(q.correct_answer)) return res.status(400).json({ error: 'Invalid correct_answer — must be A, B, C, or D' });
  }

  // Insert quiz — use runGetId() to capture the new row ID before saveDb() resets last_insert_rowid
  const quizId = db.prepare('INSERT INTO quizzes (coach_id, title, description, due_date, max_attempts) VALUES (?, ?, ?, ?, ?)').runGetId(
    req.user.id, title.trim(), description?.trim() || null, due_date || null, parseInt(max_attempts) || 1
  );

  // Insert questions
  const iqq = db.prepare('INSERT INTO quiz_questions (quiz_id, question, question_type, reference_image, option_a, option_b, option_c, option_d, correct_answer, points) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  for (const q of questions) {
    const qtype = q.question_type === 'draw_play' ? 'draw_play' : q.question_type === 'free_response' ? 'free_response' : 'multiple_choice';
    iqq.run(quizId, q.question.trim(), qtype, q.reference_image || q.question_image || null,
      q.option_a || '', q.option_b || '', q.option_c || '', q.option_d || '',
      qtype === 'draw_play' || qtype === 'free_response' ? 'MANUAL' : q.correct_answer, q.points || (qtype === 'draw_play' ? 2 : 1));
  }

  // Assign and notify players
  const iNotif = db.prepare('INSERT INTO notifications (user_id, type, related_id) VALUES (?, ?, ?)');
  if (assign_to === 'all') {
    db.prepare('INSERT INTO assignments (quiz_id, player_id) VALUES (?, ?)').run(quizId, null);
    const players = db.prepare("SELECT id FROM users WHERE role = 'player'").all();
    for (const p of players) iNotif.run(p.id, 'quiz', quizId);
  } else if (Array.isArray(assign_to)) {
    const ia = db.prepare('INSERT INTO assignments (quiz_id, player_id) VALUES (?, ?)');
    for (const pid of assign_to) { ia.run(quizId, pid); iNotif.run(pid, 'quiz', quizId); }
  }

  const created = db.prepare('SELECT * FROM quizzes WHERE id = ?').get(quizId);
  res.status(201).json(created);
});

// DELETE /api/assignments/quizzes/:id — coach deletes own quiz
router.delete('/quizzes/:id', authenticateToken, (req, res) => {
  if (req.user.role !== 'coach') return res.status(403).json({ error: 'Coach access only' });
  const db = getDb();
  const quiz = db.prepare('SELECT * FROM quizzes WHERE id = ?').get(req.params.id);
  if (!quiz) return res.status(404).json({ error: 'Quiz not found' });
  if (quiz.coach_id !== req.user.id) return res.status(403).json({ error: 'Not your quiz' });
  db.prepare('DELETE FROM submission_answers WHERE submission_id IN (SELECT id FROM submissions WHERE quiz_id = ?)').run(req.params.id);
  db.prepare('DELETE FROM submissions WHERE quiz_id = ?').run(req.params.id);
  db.prepare('DELETE FROM assignments WHERE quiz_id = ?').run(req.params.id);
  db.prepare('DELETE FROM quiz_questions WHERE quiz_id = ?').run(req.params.id);
  db.prepare('DELETE FROM quizzes WHERE id = ?').run(req.params.id);
  res.json({ success: true });
});

// ── Submissions ───────────────────────────────────────────────────

// POST /api/assignments/quizzes/:id/submit — player submits
router.post('/quizzes/:id/submit', authenticateToken, (req, res) => {
  if (req.user.role !== 'player') return res.status(403).json({ error: 'Players only' });
  const db = getDb();

  const quiz = db.prepare('SELECT * FROM quizzes WHERE id = ?').get(req.params.id);
  if (!quiz) return res.status(404).json({ error: 'Quiz not found' });
  const maxAttempts = quiz.max_attempts || 1;
  const attemptCount = db.prepare('SELECT COUNT(*) as c FROM submissions WHERE quiz_id = ? AND player_id = ?').get(req.params.id, req.user.id)?.c || 0;
  if (attemptCount >= maxAttempts) return res.status(400).json({ error: `Maximum attempts (${maxAttempts}) reached` });

  const { answers } = req.body;
  if (!answers || !Array.isArray(answers)) return res.status(400).json({ error: 'Answers required' });

  const questions = db.prepare('SELECT * FROM quiz_questions WHERE quiz_id = ?').all(req.params.id);
  let score = 0;
  const totalPoints = questions.reduce((s, q) => s + q.points, 0);
  const results = [];

  for (const answer of answers) {
    const q = questions.find(q => q.id === answer.question_id);
    if (!q) continue;
    if (q.question_type === 'draw_play' || q.question_type === 'free_response') {
      // Manual grading — save drawing/response data, mark pending (is_correct=0 until coach grades)
      results.push({ question_id: q.id, question: q.question, type: q.question_type,
        drawing_data: q.question_type === 'free_response' ? null : (answer.drawing_data || null),
        response_text: answer.response_text || null,
        is_correct: false, points: q.points });
    } else {
      const isCorrect = answer.selected_answer === q.correct_answer;
      if (isCorrect) score += q.points;
      results.push({ question_id: q.id, question: q.question, type: 'multiple_choice',
        selected: answer.selected_answer, correct: q.correct_answer, is_correct: isCorrect,
        points: q.points, options: { A: q.option_a, B: q.option_b, C: q.option_c, D: q.option_d } });
    }
  }

  const percentage = totalPoints > 0 ? Math.round((score / totalPoints) * 100) : 0;
  const subId = db.prepare('INSERT INTO submissions (quiz_id, player_id, score, total_points, percentage) VALUES (?, ?, ?, ?, ?)').runGetId(
    req.params.id, req.user.id, score, totalPoints, percentage
  );

  const isa = db.prepare('INSERT INTO submission_answers (submission_id, question_id, selected_answer, is_correct, drawing_data) VALUES (?, ?, ?, ?, ?)');
  for (const r of results) {
    if (r.type === 'draw_play' || r.type === 'free_response') {
      const drawData = r.type === 'free_response' ? JSON.stringify({ response_text: r.response_text }) : (r.drawing_data ? JSON.stringify(r.drawing_data) : null);
      isa.run(subId, r.question_id, 'MANUAL', 0, drawData);
    } else {
      isa.run(subId, r.question_id, r.selected, r.is_correct ? 1 : 0, null);
    }
  }

  const hasDrawPlay = results.some(r => r.type === 'draw_play' || r.type === 'free_response');
  // Mark the quiz notification as read — player completed the quiz
  db.prepare('UPDATE notifications SET read_status = 1 WHERE user_id = ? AND type = ? AND related_id = ?')
    .run(req.user.id, 'quiz', req.params.id);
  res.json({ score, total_points: totalPoints, percentage, grade: getGrade(percentage), results, has_draw_play: hasDrawPlay,
    manual_count: results.filter(r => r.type === 'draw_play' || r.type === 'free_response').length,
    mc_count: results.filter(r => r.type !== 'draw_play' && r.type !== 'free_response').length,
    mc_score: score,
    mc_total: results.filter(r => r.type !== 'draw_play' && r.type !== 'free_response').reduce((s, r) => s + r.points, 0) });
});

// GET /api/assignments/submissions — coach: all submissions; player: their own
router.get('/submissions', authenticateToken, (req, res) => {
  const db = getDb();
  if (req.user.role === 'coach') {
    const subs = db.prepare(`
      SELECT s.*, u.username as player_name, q.title as quiz_title
      FROM submissions s
      JOIN users u ON s.player_id = u.id
      JOIN quizzes q ON s.quiz_id = q.id
      WHERE q.coach_id = ?
      ORDER BY s.completed_at DESC
    `).all(req.user.id);
    return res.json(subs);
  }
  const subs = db.prepare(`
    SELECT s.*, q.title as quiz_title
    FROM submissions s JOIN quizzes q ON s.quiz_id = q.id
    WHERE s.player_id = ? ORDER BY s.completed_at DESC
  `).all(req.user.id);
  res.json(subs);
});

// GET /api/assignments/progress/:quiz_id — coach views per-quiz progress
router.get('/progress/:quiz_id', authenticateToken, (req, res) => {
  if (req.user.role !== 'coach') return res.status(403).json({ error: 'Coach access only' });
  const db = getDb();
  const players = db.prepare("SELECT id, username FROM users WHERE role = 'player'").all();
  const subs = db.prepare('SELECT * FROM submissions WHERE quiz_id = ?').all(req.params.quiz_id);
  const subMap = Object.fromEntries(subs.map(s => [s.player_id, s]));
  const progress = players.map(p => ({
    ...p,
    completed: !!subMap[p.id],
    score: subMap[p.id]?.score ?? null,
    total_points: subMap[p.id]?.total_points ?? null,
    percentage: subMap[p.id]?.percentage ?? null,
    completed_at: subMap[p.id]?.completed_at ?? null,
  }));
  res.json(progress);
});

// GET /api/assignments/drawings/:quiz_id — coach fetches all draw-play submissions
router.get('/drawings/:quiz_id', authenticateToken, (req, res) => {
  if (req.user.role !== 'coach') return res.status(403).json({ error: 'Coach access only' });
  const db = getDb();
  const quiz = db.prepare('SELECT * FROM quizzes WHERE id = ? AND coach_id = ?').get(req.params.quiz_id, req.user.id);
  if (!quiz) return res.status(404).json({ error: 'Quiz not found' });

  const drawings = db.prepare(`
    SELECT sa.id, sa.submission_id, sa.question_id, sa.drawing_data,
           sa.is_correct, sa.manual_grade, sa.manual_notes,
           qq.question, qq.question_type, qq.reference_image, qq.points,
           s.player_id, u.username as player_name, s.completed_at
    FROM submission_answers sa
    JOIN quiz_questions qq ON sa.question_id = qq.id
    JOIN submissions s ON sa.submission_id = s.id
    JOIN users u ON s.player_id = u.id
    WHERE qq.quiz_id = ? AND (qq.question_type = 'draw_play' OR qq.question_type = 'free_response')
    ORDER BY u.username, sa.question_id
  `).all(req.params.quiz_id);
  res.json(drawings);
});

// PATCH /api/assignments/grade-drawing — coach grades a draw-play answer
router.patch('/grade-drawing', authenticateToken, (req, res) => {
  if (req.user.role !== 'coach') return res.status(403).json({ error: 'Coach access only' });
  const db = getDb();
  const { submission_answer_id, is_correct, notes } = req.body;

  const sa = db.prepare(`
    SELECT sa.*, qq.points, s.id as sub_id
    FROM submission_answers sa
    JOIN quiz_questions qq ON sa.question_id = qq.id
    JOIN submissions s ON sa.submission_id = s.id
    JOIN quizzes q ON s.quiz_id = q.id
    WHERE sa.id = ? AND q.coach_id = ? AND (qq.question_type = 'draw_play' OR qq.question_type = 'free_response')
  `).get(submission_answer_id, req.user.id);
  if (!sa) return res.status(404).json({ error: 'Not found or not authorized' });

  const correct = is_correct ? 1 : 0;
  db.prepare('UPDATE submission_answers SET is_correct = ?, manual_grade = ?, manual_notes = ? WHERE id = ?')
    .run(correct, correct, notes || null, submission_answer_id);

  // Recalculate submission total
  const allAnswers = db.prepare(`
    SELECT sa.is_correct, qq.points FROM submission_answers sa
    JOIN quiz_questions qq ON sa.question_id = qq.id
    WHERE sa.submission_id = ?
  `).all(sa.submission_id);
  const totalPts = allAnswers.reduce((s, a) => s + a.points, 0);
  const newScore = allAnswers.reduce((s, a) => s + (a.is_correct ? a.points : 0), 0);
  const pct = totalPts > 0 ? Math.round((newScore / totalPts) * 100) : 0;
  db.prepare('UPDATE submissions SET score = ?, percentage = ? WHERE id = ?').run(newScore, pct, sa.submission_id);

  res.json({ success: true, score: newScore, total_points: totalPts, percentage: pct });
});

// GET /api/assignments/ungraded-count — count of ungraded draw/free-response answers per quiz
router.get('/ungraded-count', authenticateToken, (req, res) => {
  if (req.user.role !== 'coach') return res.status(403).json({ error: 'Coach access only' });
  const db = getDb();
  const counts = db.prepare(`
    SELECT qq.quiz_id, COUNT(*) as ungraded
    FROM submission_answers sa
    JOIN quiz_questions qq ON sa.question_id = qq.id
    JOIN quizzes q ON qq.quiz_id = q.id
    WHERE q.coach_id = ? AND (qq.question_type = 'draw_play' OR qq.question_type = 'free_response')
      AND sa.manual_grade IS NULL
    GROUP BY qq.quiz_id
  `).all(req.user.id);
  const map = {};
  counts.forEach(c => { map[c.quiz_id] = c.ungraded; });
  res.json(map);
});

// GET /api/assignments/profile/:player_id — coach views player profile; player views own
router.get('/profile/:player_id', authenticateToken, (req, res) => {
  if (req.user.role !== 'coach' && req.user.id !== parseInt(req.params.player_id))
    return res.status(403).json({ error: 'Not authorized' });
  const db = getDb();
  const player = db.prepare("SELECT id, username, position, jersey_number FROM users WHERE id = ? AND role = 'player'").get(req.params.player_id);
  if (!player) return res.status(404).json({ error: 'Player not found' });

  const submissions = db.prepare(`
    SELECT s.*, q.title as quiz_title, q.max_attempts
    FROM submissions s JOIN quizzes q ON s.quiz_id = q.id
    WHERE s.player_id = ? ORDER BY s.completed_at DESC
  `).all(req.params.player_id);

  const weaknesses = db.prepare(`
    SELECT qq.question, qq.question_type, COUNT(*) as attempts,
      SUM(sa.is_correct) as correct,
      ROUND(AVG(sa.is_correct) * 100, 1) as pct_correct
    FROM submission_answers sa
    JOIN quiz_questions qq ON sa.question_id = qq.id
    JOIN submissions s ON sa.submission_id = s.id
    WHERE s.player_id = ? AND qq.question_type != 'draw_play' AND qq.question_type != 'free_response'
    GROUP BY qq.id HAVING attempts >= 1
    ORDER BY pct_correct ASC LIMIT 10
  `).all(req.params.player_id);

  const pbViews = db.prepare(`
    SELECT p.title, SUM(pv.duration_seconds) as total_seconds, MAX(pv.viewed_at) as last_viewed
    FROM playbook_views pv JOIN playbook p ON pv.playbook_id = p.id
    WHERE pv.user_id = ? GROUP BY pv.playbook_id ORDER BY total_seconds DESC LIMIT 10
  `).all(req.params.player_id);

  const assigned = db.prepare(`
    SELECT COUNT(DISTINCT q.id) as total
    FROM quizzes q JOIN assignments a ON (a.player_id IS NULL OR a.player_id = ?) AND a.quiz_id = q.id
  `).get(req.params.player_id);

  res.json({ player, submissions, weaknesses, pb_views: pbViews, total_assigned: assigned?.total || 0 });
});

// GET /api/assignments/submission-detail/:id — coach views full answer breakdown for one submission
router.get('/submission-detail/:id', authenticateToken, (req, res) => {
  if (req.user.role !== 'coach') return res.status(403).json({ error: 'Coach access only' });
  const db = getDb();
  const sub = db.prepare(`
    SELECT s.*, q.title as quiz_title, u.username as player_name
    FROM submissions s
    JOIN quizzes q ON s.quiz_id = q.id
    JOIN users u ON s.player_id = u.id
    WHERE s.id = ? AND q.coach_id = ?
  `).get(req.params.id, req.user.id);
  if (!sub) return res.status(404).json({ error: 'Submission not found' });

  const answers = db.prepare(`
    SELECT sa.id, sa.selected_answer, sa.is_correct, sa.drawing_data, sa.manual_grade, sa.manual_notes,
           qq.question, qq.question_type, qq.option_a, qq.option_b, qq.option_c, qq.option_d,
           qq.correct_answer, qq.points, qq.reference_image
    FROM submission_answers sa
    JOIN quiz_questions qq ON sa.question_id = qq.id
    WHERE sa.submission_id = ?
    ORDER BY qq.id ASC
  `).all(req.params.id);

  res.json({ submission: sub, answers });
});

// PATCH /api/assignments/profile/:player_id — player updates own profile
router.patch('/profile/:player_id', authenticateToken, (req, res) => {
  if (req.user.id !== parseInt(req.params.player_id) && req.user.role !== 'coach')
    return res.status(403).json({ error: 'Not authorized' });
  const db = getDb();
  const { position, jersey_number } = req.body;
  db.prepare('UPDATE users SET position = ?, jersey_number = ? WHERE id = ?')
    .run(position || null, jersey_number || null, req.params.player_id);
  res.json({ success: true });
});

function getGrade(pct) {
  if (pct >= 90) return 'A'; if (pct >= 80) return 'B';
  if (pct >= 70) return 'C'; if (pct >= 60) return 'D'; return 'F';
}

module.exports = router;
