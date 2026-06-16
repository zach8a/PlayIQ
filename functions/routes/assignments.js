const express = require('express');
const multer = require('multer');
const { v4: uuid } = require('uuid');
const { db, bucket } = require('../firebase');
const { requireAuth, requireCoach } = require('../middleware/authMiddleware');

const router = express.Router();

const refImgUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith('image/')) return cb(null, true);
    cb(new Error('Images only'));
  },
});

function getGrade(pct) {
  if (pct >= 90) return 'A';
  if (pct >= 80) return 'B';
  if (pct >= 70) return 'C';
  if (pct >= 60) return 'D';
  return 'F';
}

// GET /api/assignments/ref-image/:name — redirect to Firebase Storage URL
// No auth required: browsers can't send Authorization headers for <img> tags.
router.get('/ref-image/:name', async (req, res) => {
  try {
    const snap = await db.collection('ref_images').doc(req.params.name).get();
    if (!snap.exists) return res.status(404).send('Not found');
    res.redirect(snap.data().file_url);
  } catch (err) {
    console.error('GET /assignments/ref-image/:name error:', err);
    res.status(404).send('Not found');
  }
});

router.use(requireAuth);

// ── Reference Images ──────────────────────────────────────────────

// POST /api/assignments/ref-image — coach uploads reference image
router.post('/ref-image', requireCoach, (req, res) => {
  refImgUpload.single('image')(req, res, async (err) => {
    if (err) return res.status(400).json({ error: err.message });
    if (!req.file) return res.status(400).json({ error: 'No image uploaded' });

    try {
      const safe = req.file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
      const storedName = `ref-${Date.now()}-${safe}`;
      const storagePath = `ref-images/${storedName}`;

      const fileRef = bucket.file(storagePath);
      await fileRef.save(req.file.buffer, { metadata: { contentType: req.file.mimetype } });
      await fileRef.makePublic();
      const file_url = `https://storage.googleapis.com/${bucket.name}/${storagePath}`;

      // Store the name → url mapping in Firestore for lookup
      await db.collection('ref_images').doc(storedName).set({ file_url, storage_path: storagePath });

      res.json({ stored_name: storedName, file_url });
    } catch (innerErr) {
      console.error('POST /assignments/ref-image error:', innerErr);
      res.status(500).json({ error: 'Failed to upload image' });
    }
  });
});

// ── Players ───────────────────────────────────────────────────────

// GET /api/assignments/players — all players list (for quiz assignment UI)
router.get('/players', requireCoach, async (req, res) => {
  try {
    const snap = await db.collection('users').where('role', '==', 'player').orderBy('username').get();
    const players = snap.docs.map(doc => ({
      id: doc.id,
      username: doc.data().username,
      position: doc.data().position || null,
    }));
    res.json(players);
  } catch (err) {
    console.error('GET /assignments/players error:', err);
    res.status(500).json({ error: 'Failed to fetch players' });
  }
});

// ── Coach Analytics ───────────────────────────────────────────────

// GET /api/assignments/understanding — question correctness breakdown
router.get('/understanding', requireCoach, async (req, res) => {
  try {
    const uid = req.user.uid;

    // Get all quizzes by this coach
    const quizzesSnap = await db.collection('quizzes').where('coach_id', '==', uid).get();
    const quizIds = quizzesSnap.docs.map(d => d.id);
    const quizTitleMap = {};
    quizzesSnap.docs.forEach(d => { quizTitleMap[d.id] = d.data().title; });

    if (quizIds.length === 0) return res.json({ overall: { total_answers: 0, correct_answers: 0, overall_pct: 0 }, questions: [] });

    // Get all submissions for these quizzes
    const allAnswers = []; // { question_id, question, question_type, is_correct, points, quiz_title }
    let totalAnswers = 0;
    let totalCorrect = 0;

    for (const quizDoc of quizzesSnap.docs) {
      const quiz = quizDoc.data();
      const questions = quiz.questions || [];
      const qMap = {};
      for (const q of questions) { qMap[q.id] = q; }

      // Get all submissions for this quiz
      const subsSnap = await db.collection('submissions').where('quiz_id', '==', quizDoc.id).get();
      for (const subDoc of subsSnap.docs) {
        const answers = subDoc.data().answers || [];
        for (const a of answers) {
          const q = qMap[a.question_id];
          if (!q) continue;
          if (q.question_type === 'draw_play' || q.question_type === 'free_response') continue;
          totalAnswers++;
          if (a.is_correct) totalCorrect++;
          allAnswers.push({
            question_id: a.question_id,
            question: q.question,
            question_type: q.question_type,
            is_correct: a.is_correct ? 1 : 0,
            points: q.points,
            quiz_title: quizTitleMap[quizDoc.id] || '',
          });
        }
      }
    }

    const overall = {
      total_answers: totalAnswers,
      correct_answers: totalCorrect,
      overall_pct: totalAnswers > 0 ? Math.round((totalCorrect / totalAnswers) * 1000) / 10 : 0,
    };

    // Group by question_id
    const qStats = {};
    for (const a of allAnswers) {
      if (!qStats[a.question_id]) {
        qStats[a.question_id] = { id: a.question_id, question: a.question, question_type: a.question_type, quiz_title: a.quiz_title, attempts: 0, correct: 0 };
      }
      qStats[a.question_id].attempts++;
      qStats[a.question_id].correct += a.is_correct;
    }

    const questions = Object.values(qStats)
      .filter(q => q.attempts >= 1)
      .map(q => ({ ...q, pct_correct: Math.round((q.correct / q.attempts) * 1000) / 10 }))
      .sort((a, b) => a.pct_correct - b.pct_correct)
      .slice(0, 20);

    res.json({ overall, questions });
  } catch (err) {
    console.error('GET /assignments/understanding error:', err);
    res.status(500).json({ error: 'Failed to fetch understanding data' });
  }
});

// GET /api/assignments/needs-help — players with incomplete quizzes
router.get('/needs-help', requireCoach, async (req, res) => {
  try {
    const uid = req.user.uid;

    const [quizzesSnap, playersSnap] = await Promise.all([
      db.collection('quizzes').where('coach_id', '==', uid).get(),
      db.collection('users').where('role', '==', 'player').get(),
    ]);

    const players = playersSnap.docs.map(d => ({ uid: d.id, username: d.data().username }));
    const quizzes = quizzesSnap.docs.map(d => ({ id: d.id, ...d.data() }));

    // For each player, compute assigned quizzes and completions
    const result = [];
    for (const player of players) {
      // Assigned quizzes: assign_to === 'all' OR assign_to array contains player uid
      const assigned = quizzes.filter(q =>
        q.assign_to === 'all' || (Array.isArray(q.assign_to) && q.assign_to.includes(player.uid))
      );

      if (assigned.length === 0) continue;

      // Check submissions for each quiz
      const subsSnap = await db.collection('submissions').where('player_id', '==', player.uid).get();
      const completedQuizIds = new Set(subsSnap.docs.map(d => d.data().quiz_id));

      const completed = assigned.filter(q => completedQuizIds.has(q.id)).length;
      const pending = assigned.length - completed;
      if (pending > 0) {
        result.push({
          id: player.uid,
          username: player.username,
          total_assigned: assigned.length,
          completed,
          pending,
        });
      }
    }

    result.sort((a, b) => b.pending - a.pending);
    res.json(result);
  } catch (err) {
    console.error('GET /assignments/needs-help error:', err);
    res.status(500).json({ error: 'Failed to fetch needs-help data' });
  }
});

// GET /api/assignments/ungraded-count — ungraded draw/free-response answers per quiz
router.get('/ungraded-count', requireCoach, async (req, res) => {
  try {
    const uid = req.user.uid;
    const quizzesSnap = await db.collection('quizzes').where('coach_id', '==', uid).get();
    const quizIds = quizzesSnap.docs.map(d => d.id);

    if (quizIds.length === 0) return res.json({});

    const map = {};

    for (const quizDoc of quizzesSnap.docs) {
      const quiz = quizDoc.data();
      const questions = quiz.questions || [];
      const manualQIds = new Set(
        questions.filter(q => q.question_type === 'draw_play' || q.question_type === 'free_response').map(q => q.id)
      );
      if (manualQIds.size === 0) continue;

      const subsSnap = await db.collection('submissions').where('quiz_id', '==', quizDoc.id).get();
      let ungradedCount = 0;
      for (const subDoc of subsSnap.docs) {
        const answers = subDoc.data().answers || [];
        for (const a of answers) {
          if (manualQIds.has(a.question_id) && a.manual_grade === null || a.manual_grade === undefined) {
            ungradedCount++;
          }
        }
      }
      if (ungradedCount > 0) map[quizDoc.id] = ungradedCount;
    }

    res.json(map);
  } catch (err) {
    console.error('GET /assignments/ungraded-count error:', err);
    res.status(500).json({ error: 'Failed to fetch ungraded count' });
  }
});

// ── Quizzes ───────────────────────────────────────────────────────

// GET /api/assignments/quizzes — coach: their quizzes; player: assigned quizzes
router.get('/quizzes', async (req, res) => {
  try {
    if (req.user.role === 'coach') {
      const snap = await db.collection('quizzes').where('coach_id', '==', req.user.uid).orderBy('created_at', 'desc').get();

      const quizzes = await Promise.all(snap.docs.map(async doc => {
        const data = doc.data();
        const subsSnap = await db.collection('submissions').where('quiz_id', '==', doc.id).get();
        const playerIds = new Set(subsSnap.docs.map(d => d.data().player_id));

        // Get total players
        const totalPlayersSnap = await db.collection('users').where('role', '==', 'player').get();

        return {
          id: doc.id,
          ...data,
          question_count: (data.questions || []).length,
          submissions_count: playerIds.size,
          total_players: totalPlayersSnap.size,
        };
      }));

      return res.json(quizzes);
    }

    // Player view: assigned quizzes (assign_to === 'all' OR contains player uid)
    const uid = req.user.uid;
    const [allSnap, specificSnap] = await Promise.all([
      db.collection('quizzes').where('assign_to', '==', 'all').get(),
      db.collection('quizzes').where('assign_to', 'array-contains', uid).get(),
    ]);

    // Merge and deduplicate
    const seen = new Set();
    const docs = [];
    for (const doc of [...allSnap.docs, ...specificSnap.docs]) {
      if (!seen.has(doc.id)) { seen.add(doc.id); docs.push(doc); }
    }
    docs.sort((a, b) => (b.data().created_at || '').localeCompare(a.data().created_at || ''));

    // Get player's submissions
    const subsSnap = await db.collection('submissions').where('player_id', '==', uid).get();
    const subByQuiz = {};
    subsSnap.docs.forEach(d => {
      const data = d.data();
      if (!subByQuiz[data.quiz_id]) subByQuiz[data.quiz_id] = [];
      subByQuiz[data.quiz_id].push({ id: d.id, ...data });
    });

    const quizzes = docs.map(doc => {
      const data = doc.data();
      const mySubs = subByQuiz[doc.id] || [];
      const latestSub = mySubs.sort((a, b) => (b.completed_at || '').localeCompare(a.completed_at || ''))[0];

      // Count pending manual grades
      let pending_manual = 0;
      if (latestSub) {
        const answers = latestSub.answers || [];
        pending_manual = answers.filter(a => a.manual_grade === null || a.manual_grade === undefined).length;
      }

      return {
        id: doc.id,
        ...data,
        question_count: (data.questions || []).length,
        submission_id: latestSub?.id || null,
        my_score: latestSub?.percentage ?? null,
        attempt_count: mySubs.length,
        pending_manual,
      };
    });

    res.json(quizzes);
  } catch (err) {
    console.error('GET /assignments/quizzes error:', err);
    res.status(500).json({ error: 'Failed to fetch quizzes' });
  }
});

// GET /api/assignments/quizzes/:id — quiz detail with embedded questions
router.get('/quizzes/:id', async (req, res) => {
  try {
    const snap = await db.collection('quizzes').doc(req.params.id).get();
    if (!snap.exists) return res.status(404).json({ error: 'Quiz not found' });

    const quiz = { id: snap.id, ...snap.data() };

    // Get coach name if not embedded
    if (!quiz.coach_name && quiz.coach_id) {
      const coachSnap = await db.collection('users').doc(quiz.coach_id).get();
      if (coachSnap.exists) quiz.coach_name = coachSnap.data().username;
    }

    // Check if player already submitted
    let submission = null;
    if (req.user.role === 'player') {
      const subSnap = await db.collection('submissions')
        .where('quiz_id', '==', req.params.id)
        .where('player_id', '==', req.user.uid)
        .limit(1)
        .get();
      if (!subSnap.empty) {
        submission = { id: subSnap.docs[0].id, ...subSnap.docs[0].data() };
      }
    }

    // For players, strip correct_answer from questions
    const questions = quiz.questions || [];
    const playerQuestions = req.user.role === 'player'
      ? questions.map(q => {
          const { correct_answer, ...rest } = q;
          return rest;
        })
      : questions;

    res.json({ quiz: { ...quiz, questions: playerQuestions }, questions: playerQuestions, submission });
  } catch (err) {
    console.error('GET /assignments/quizzes/:id error:', err);
    res.status(500).json({ error: 'Failed to fetch quiz' });
  }
});

// POST /api/assignments/quizzes — coach creates quiz
router.post('/quizzes', requireCoach, async (req, res) => {
  try {
    const { title, description, due_date, questions = [], assign_to = 'all', max_attempts = 1 } = req.body;

    if (!title?.trim()) return res.status(400).json({ error: 'Quiz title required' });
    if (!questions.length) return res.status(400).json({ error: 'At least one question required' });

    for (const q of questions) {
      if (!q.question?.trim()) return res.status(400).json({ error: 'All questions must have text' });
      if (q.question_type === 'draw_play' || q.question_type === 'free_response') continue;
      if (!['A','B','C','D'].includes(q.correct_answer)) {
        return res.status(400).json({ error: 'Invalid correct_answer — must be A, B, C, or D' });
      }
    }

    const now = new Date().toISOString();

    // Build questions array with generated IDs
    const builtQuestions = questions.map(q => {
      const qtype = q.question_type === 'draw_play' ? 'draw_play'
        : q.question_type === 'free_response' ? 'free_response'
        : 'multiple_choice';
      return {
        id: uuid(),
        question: q.question.trim(),
        question_type: qtype,
        option_a: q.option_a || '',
        option_b: q.option_b || '',
        option_c: q.option_c || '',
        option_d: q.option_d || '',
        correct_answer: (qtype === 'draw_play' || qtype === 'free_response') ? 'MANUAL' : q.correct_answer,
        points: q.points || (qtype === 'draw_play' ? 2 : 1),
        reference_image: q.reference_image || q.question_image || null,
      };
    });

    const quizData = {
      coach_id: req.user.uid,
      coach_name: req.user.username,
      title: title.trim(),
      description: description?.trim() || null,
      due_date: due_date || null,
      max_attempts: parseInt(max_attempts) || 1,
      assign_to,
      questions: builtQuestions,
      question_count: builtQuestions.length,
      created_at: now,
    };

    const docRef = await db.collection('quizzes').add(quizData);

    // Assign and notify players
    const playersSnap = await db.collection('users').where('role', '==', 'player').get();
    const toNotify = assign_to === 'all'
      ? playersSnap.docs.map(d => d.id)
      : playersSnap.docs.map(d => d.id).filter(uid => Array.isArray(assign_to) && assign_to.includes(uid));

    const batch = db.batch();
    toNotify.forEach(pUid => {
      const notifRef = db.collection('notifications').doc(pUid).collection('items').doc();
      batch.set(notifRef, { type: 'quiz', related_id: docRef.id, read_status: false, created_at: now });
    });
    await batch.commit();

    const created = { id: docRef.id, ...quizData };
    res.status(201).json(created);
  } catch (err) {
    console.error('POST /assignments/quizzes error:', err);
    res.status(500).json({ error: 'Failed to create quiz' });
  }
});

// DELETE /api/assignments/quizzes/:id — coach deletes own quiz
router.delete('/quizzes/:id', requireCoach, async (req, res) => {
  try {
    const ref = db.collection('quizzes').doc(req.params.id);
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ error: 'Quiz not found' });
    if (snap.data().coach_id !== req.user.uid) return res.status(403).json({ error: 'Not your quiz' });

    // Delete all submissions for this quiz
    const subsSnap = await db.collection('submissions').where('quiz_id', '==', req.params.id).get();
    const batch = db.batch();
    subsSnap.docs.forEach(d => batch.delete(d.ref));
    batch.delete(ref);
    await batch.commit();

    res.json({ success: true });
  } catch (err) {
    console.error('DELETE /assignments/quizzes/:id error:', err);
    res.status(500).json({ error: 'Failed to delete quiz' });
  }
});

// ── Submissions ───────────────────────────────────────────────────

// POST /api/assignments/quizzes/:id/submit — player submits quiz
router.post('/quizzes/:id/submit', async (req, res) => {
  try {
    if (req.user.role !== 'player') return res.status(403).json({ error: 'Players only' });

    const quizSnap = await db.collection('quizzes').doc(req.params.id).get();
    if (!quizSnap.exists) return res.status(404).json({ error: 'Quiz not found' });

    const quiz = quizSnap.data();
    const maxAttempts = quiz.max_attempts || 1;

    // Check attempt count
    const prevSubsSnap = await db.collection('submissions')
      .where('quiz_id', '==', req.params.id)
      .where('player_id', '==', req.user.uid)
      .get();
    if (prevSubsSnap.size >= maxAttempts) {
      return res.status(400).json({ error: `Maximum attempts (${maxAttempts}) reached` });
    }

    const { answers } = req.body;
    if (!answers || !Array.isArray(answers)) return res.status(400).json({ error: 'Answers required' });

    const questions = quiz.questions || [];
    const qMap = {};
    for (const q of questions) { qMap[q.id] = q; }

    let score = 0;
    const totalPoints = questions.reduce((s, q) => s + (q.points || 1), 0);
    const results = [];
    const storedAnswers = [];

    for (const answer of answers) {
      const q = qMap[answer.question_id];
      if (!q) continue;

      if (q.question_type === 'draw_play' || q.question_type === 'free_response') {
        const drawData = q.question_type === 'free_response'
          ? JSON.stringify({ response_text: answer.response_text || null })
          : (answer.drawing_data ? JSON.stringify(answer.drawing_data) : null);

        storedAnswers.push({
          question_id: q.id,
          selected_answer: 'MANUAL',
          is_correct: false,
          drawing_data: drawData,
          manual_grade: null,
          manual_notes: null,
        });
        results.push({
          question_id: q.id,
          question: q.question,
          type: q.question_type,
          drawing_data: answer.drawing_data || null,
          response_text: answer.response_text || null,
          is_correct: false,
          points: q.points || 2,
        });
      } else {
        const isCorrect = answer.selected_answer === q.correct_answer;
        if (isCorrect) score += (q.points || 1);
        storedAnswers.push({
          question_id: q.id,
          selected_answer: answer.selected_answer,
          is_correct: isCorrect,
          drawing_data: null,
          manual_grade: null,
          manual_notes: null,
        });
        results.push({
          question_id: q.id,
          question: q.question,
          type: 'multiple_choice',
          selected: answer.selected_answer,
          correct: q.correct_answer,
          is_correct: isCorrect,
          points: q.points || 1,
          options: { A: q.option_a, B: q.option_b, C: q.option_c, D: q.option_d },
        });
      }
    }

    const percentage = totalPoints > 0 ? Math.round((score / totalPoints) * 100) : 0;
    const now = new Date().toISOString();

    const subRef = await db.collection('submissions').add({
      quiz_id: req.params.id,
      player_id: req.user.uid,
      player_name: req.user.username,
      quiz_title: quiz.title,
      score,
      total_points: totalPoints,
      percentage,
      completed_at: now,
      answers: storedAnswers,
    });

    // Mark the quiz notification as read for this player
    const notifSnap = await db.collection('notifications').doc(req.user.uid).collection('items')
      .where('type', '==', 'quiz')
      .where('related_id', '==', req.params.id)
      .where('read_status', '==', false)
      .get();
    if (!notifSnap.empty) {
      const batch = db.batch();
      notifSnap.docs.forEach(d => batch.update(d.ref, { read_status: true }));
      await batch.commit();
    }

    const hasDrawPlay = results.some(r => r.type === 'draw_play' || r.type === 'free_response');
    const manualResults = results.filter(r => r.type === 'draw_play' || r.type === 'free_response');
    const mcResults = results.filter(r => r.type !== 'draw_play' && r.type !== 'free_response');

    res.json({
      score,
      total_points: totalPoints,
      percentage,
      grade: getGrade(percentage),
      results,
      has_draw_play: hasDrawPlay,
      manual_count: manualResults.length,
      mc_count: mcResults.length,
      mc_score: score,
      mc_total: mcResults.reduce((s, r) => s + (r.points || 1), 0),
    });
  } catch (err) {
    console.error('POST /assignments/quizzes/:id/submit error:', err);
    res.status(500).json({ error: 'Failed to submit quiz' });
  }
});

// GET /api/assignments/submissions — coach: all their submissions; player: own
router.get('/submissions', async (req, res) => {
  try {
    if (req.user.role === 'coach') {
      // Get all coach's quizzes first
      const quizzesSnap = await db.collection('quizzes').where('coach_id', '==', req.user.uid).get();
      const quizIds = quizzesSnap.docs.map(d => d.id);
      if (quizIds.length === 0) return res.json([]);

      // Fetch submissions for each quiz (Firestore 'in' supports up to 30 elements)
      const chunks = [];
      for (let i = 0; i < quizIds.length; i += 30) chunks.push(quizIds.slice(i, i + 30));

      const allSubs = [];
      for (const chunk of chunks) {
        const snap = await db.collection('submissions').where('quiz_id', 'in', chunk).orderBy('completed_at', 'desc').get();
        snap.docs.forEach(d => allSubs.push({ id: d.id, ...d.data() }));
      }
      allSubs.sort((a, b) => (b.completed_at || '').localeCompare(a.completed_at || ''));
      return res.json(allSubs);
    }

    // Player: own submissions
    // Requires Firestore index: submissions (player_id ASC, completed_at DESC)
    const snap = await db.collection('submissions')
      .where('player_id', '==', req.user.uid)
      .orderBy('completed_at', 'desc')
      .get();
    const subs = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    res.json(subs);
  } catch (err) {
    console.error('GET /assignments/submissions error:', err);
    res.status(500).json({ error: 'Failed to fetch submissions' });
  }
});

// GET /api/assignments/progress/:quiz_id — per-quiz completion progress (coach only)
router.get('/progress/:quiz_id', requireCoach, async (req, res) => {
  try {
    const [playersSnap, subsSnap] = await Promise.all([
      db.collection('users').where('role', '==', 'player').get(),
      db.collection('submissions').where('quiz_id', '==', req.params.quiz_id).get(),
    ]);

    const subMap = {};
    subsSnap.docs.forEach(d => { subMap[d.data().player_id] = { id: d.id, ...d.data() }; });

    const progress = playersSnap.docs.map(pDoc => {
      const sub = subMap[pDoc.id];
      return {
        id: pDoc.id,
        username: pDoc.data().username,
        completed: !!sub,
        score: sub?.score ?? null,
        total_points: sub?.total_points ?? null,
        percentage: sub?.percentage ?? null,
        completed_at: sub?.completed_at ?? null,
      };
    });

    res.json(progress);
  } catch (err) {
    console.error('GET /assignments/progress/:quiz_id error:', err);
    res.status(500).json({ error: 'Failed to fetch progress' });
  }
});

// GET /api/assignments/drawings/:quiz_id — draw-play submissions for grading (coach only)
router.get('/drawings/:quiz_id', requireCoach, async (req, res) => {
  try {
    const quizSnap = await db.collection('quizzes').doc(req.params.quiz_id).get();
    if (!quizSnap.exists || quizSnap.data().coach_id !== req.user.uid) {
      return res.status(404).json({ error: 'Quiz not found' });
    }

    const quiz = quizSnap.data();
    const manualQuestions = (quiz.questions || []).filter(
      q => q.question_type === 'draw_play' || q.question_type === 'free_response'
    );
    const manualQMap = {};
    manualQuestions.forEach(q => { manualQMap[q.id] = q; });

    const subsSnap = await db.collection('submissions').where('quiz_id', '==', req.params.quiz_id).get();

    const drawings = [];
    for (const subDoc of subsSnap.docs) {
      const sub = subDoc.data();
      // Fetch player username
      const playerSnap = await db.collection('users').doc(sub.player_id).get();
      const playerName = playerSnap.exists ? playerSnap.data().username : sub.player_name || 'Unknown';

      const answers = sub.answers || [];
      for (let idx = 0; idx < answers.length; idx++) {
        const a = answers[idx];
        const q = manualQMap[a.question_id];
        if (!q) continue;
        drawings.push({
          id: `${subDoc.id}_${a.question_id}`,
          submission_id: subDoc.id,
          question_id: a.question_id,
          drawing_data: a.drawing_data,
          is_correct: a.is_correct,
          manual_grade: a.manual_grade ?? null,
          manual_notes: a.manual_notes ?? null,
          question: q.question,
          question_type: q.question_type,
          reference_image: q.reference_image || null,
          points: q.points,
          player_id: sub.player_id,
          player_name: playerName,
          completed_at: sub.completed_at,
          answer_index: idx,
        });
      }
    }

    // Sort by player name then question_id
    drawings.sort((a, b) => {
      if (a.player_name !== b.player_name) return a.player_name.localeCompare(b.player_name);
      return a.question_id.localeCompare(b.question_id);
    });

    res.json(drawings);
  } catch (err) {
    console.error('GET /assignments/drawings/:quiz_id error:', err);
    res.status(500).json({ error: 'Failed to fetch drawings' });
  }
});

// PATCH /api/assignments/grade-drawing — coach grades a draw/free-response answer
// Body: { submission_id, question_id, is_correct, notes }
router.patch('/grade-drawing', requireCoach, async (req, res) => {
  try {
    const { submission_id, question_id, is_correct, notes } = req.body;
    if (!submission_id || !question_id) {
      return res.status(400).json({ error: 'submission_id and question_id required' });
    }

    const subRef = db.collection('submissions').doc(submission_id);
    const subSnap = await subRef.get();
    if (!subSnap.exists) return res.status(404).json({ error: 'Submission not found' });

    const sub = subSnap.data();

    // Verify the quiz belongs to this coach
    const quizSnap = await db.collection('quizzes').doc(sub.quiz_id).get();
    if (!quizSnap.exists || quizSnap.data().coach_id !== req.user.uid) {
      return res.status(403).json({ error: 'Not authorized' });
    }

    const quiz = quizSnap.data();
    const questions = quiz.questions || [];
    const targetQ = questions.find(q => q.id === question_id);
    if (!targetQ || (targetQ.question_type !== 'draw_play' && targetQ.question_type !== 'free_response')) {
      return res.status(404).json({ error: 'Question not found or not gradeable' });
    }

    // Update the answer in the answers array
    const answers = sub.answers || [];
    const answerIdx = answers.findIndex(a => a.question_id === question_id);
    if (answerIdx === -1) return res.status(404).json({ error: 'Answer not found in submission' });

    answers[answerIdx] = {
      ...answers[answerIdx],
      is_correct: !!is_correct,
      manual_grade: is_correct ? 1 : 0,
      manual_notes: notes || null,
    };

    // Recalculate score
    const qMap = {};
    questions.forEach(q => { qMap[q.id] = q; });
    const totalPts = questions.reduce((s, q) => s + (q.points || 1), 0);
    const newScore = answers.reduce((s, a) => {
      if (!a.is_correct) return s;
      const q = qMap[a.question_id];
      return s + (q?.points || 1);
    }, 0);
    const pct = totalPts > 0 ? Math.round((newScore / totalPts) * 100) : 0;

    await subRef.update({ answers, score: newScore, percentage: pct });

    res.json({ success: true, score: newScore, total_points: totalPts, percentage: pct });
  } catch (err) {
    console.error('PATCH /assignments/grade-drawing error:', err);
    res.status(500).json({ error: 'Failed to grade answer' });
  }
});

// GET /api/assignments/submission-detail/:id — full submission answer breakdown (coach only)
router.get('/submission-detail/:id', requireCoach, async (req, res) => {
  try {
    const subSnap = await db.collection('submissions').doc(req.params.id).get();
    if (!subSnap.exists) return res.status(404).json({ error: 'Submission not found' });

    const sub = subSnap.data();

    // Verify quiz belongs to this coach
    const quizSnap = await db.collection('quizzes').doc(sub.quiz_id).get();
    if (!quizSnap.exists || quizSnap.data().coach_id !== req.user.uid) {
      return res.status(404).json({ error: 'Submission not found' });
    }

    const quiz = quizSnap.data();
    const qMap = {};
    (quiz.questions || []).forEach(q => { qMap[q.id] = q; });

    const submission = { id: subSnap.id, ...sub };
    const answers = (sub.answers || []).map(a => {
      const q = qMap[a.question_id] || {};
      return {
        ...a,
        question: q.question || null,
        question_type: q.question_type || null,
        option_a: q.option_a || null,
        option_b: q.option_b || null,
        option_c: q.option_c || null,
        option_d: q.option_d || null,
        correct_answer: q.correct_answer || null,
        points: q.points || 1,
        reference_image: q.reference_image || null,
      };
    });

    res.json({ submission, answers });
  } catch (err) {
    console.error('GET /assignments/submission-detail/:id error:', err);
    res.status(500).json({ error: 'Failed to fetch submission detail' });
  }
});

// ── Profile ───────────────────────────────────────────────────────

// GET /api/assignments/profile/:player_id — player profile with submission history
router.get('/profile/:player_id', async (req, res) => {
  try {
    const { player_id } = req.params;
    if (req.user.role !== 'coach' && req.user.uid !== player_id) {
      return res.status(403).json({ error: 'Not authorized' });
    }

    const playerSnap = await db.collection('users').doc(player_id).get();
    if (!playerSnap.exists || playerSnap.data().role !== 'player') {
      return res.status(404).json({ error: 'Player not found' });
    }

    const player = {
      id: playerSnap.id,
      username: playerSnap.data().username,
      position: playerSnap.data().position || null,
      jersey_number: playerSnap.data().jersey_number || null,
    };

    // Get submissions
    const subsSnap = await db.collection('submissions')
      .where('player_id', '==', player_id)
      .orderBy('completed_at', 'desc')
      .get();
    const submissions = subsSnap.docs.map(d => ({ id: d.id, ...d.data() }));

    // Compute weaknesses: group answers by question, find low pct_correct
    const qStats = {};
    let totalAssigned = 0;

    for (const subDoc of subsSnap.docs) {
      const sub = subDoc.data();
      const quizSnap = await db.collection('quizzes').doc(sub.quiz_id).get();
      if (!quizSnap.exists) continue;
      const quiz = quizSnap.data();
      const qMap = {};
      (quiz.questions || []).forEach(q => { qMap[q.id] = q; });

      for (const a of (sub.answers || [])) {
        const q = qMap[a.question_id];
        if (!q || q.question_type === 'draw_play' || q.question_type === 'free_response') continue;
        if (!qStats[a.question_id]) {
          qStats[a.question_id] = { question: q.question, question_type: q.question_type, attempts: 0, correct: 0 };
        }
        qStats[a.question_id].attempts++;
        if (a.is_correct) qStats[a.question_id].correct++;
      }
    }

    const weaknesses = Object.values(qStats)
      .map(s => ({ ...s, pct_correct: Math.round((s.correct / s.attempts) * 1000) / 10 }))
      .sort((a, b) => a.pct_correct - b.pct_correct)
      .slice(0, 10);

    // Playbook views
    const pbViewsSnap = await db.collection('playbook_views').where('user_id', '==', player_id).get();
    const pbViewsByPlaybook = {};
    pbViewsSnap.docs.forEach(d => {
      const v = d.data();
      if (!pbViewsByPlaybook[v.playbook_id]) pbViewsByPlaybook[v.playbook_id] = { total_seconds: 0, last_viewed: null };
      pbViewsByPlaybook[v.playbook_id].total_seconds += v.duration_seconds || 0;
      const vAt = v.viewed_at;
      if (!pbViewsByPlaybook[v.playbook_id].last_viewed || vAt > pbViewsByPlaybook[v.playbook_id].last_viewed) {
        pbViewsByPlaybook[v.playbook_id].last_viewed = vAt;
      }
    });

    // Fetch playbook titles
    const pb_views = [];
    for (const [pbId, stats] of Object.entries(pbViewsByPlaybook)) {
      const pbSnap = await db.collection('playbook').doc(pbId).get();
      pb_views.push({
        title: pbSnap.exists ? pbSnap.data().title : 'Unknown',
        total_seconds: stats.total_seconds,
        last_viewed: stats.last_viewed,
      });
    }
    pb_views.sort((a, b) => b.total_seconds - a.total_seconds);
    const topPbViews = pb_views.slice(0, 10);

    // Total assigned quizzes
    const allQuizzesSnap = await db.collection('quizzes').get();
    const assignedQuizzes = allQuizzesSnap.docs.filter(d => {
      const data = d.data();
      return data.assign_to === 'all' || (Array.isArray(data.assign_to) && data.assign_to.includes(player_id));
    });
    totalAssigned = assignedQuizzes.length;

    res.json({ player, submissions, weaknesses, pb_views: topPbViews, total_assigned: totalAssigned });
  } catch (err) {
    console.error('GET /assignments/profile/:player_id error:', err);
    res.status(500).json({ error: 'Failed to fetch player profile' });
  }
});

// PATCH /api/assignments/profile/:player_id — update profile
router.patch('/profile/:player_id', async (req, res) => {
  try {
    const { player_id } = req.params;
    if (req.user.uid !== player_id && req.user.role !== 'coach') {
      return res.status(403).json({ error: 'Not authorized' });
    }

    const { position, jersey_number } = req.body;
    await db.collection('users').doc(player_id).update({
      position: position || null,
      jersey_number: jersey_number || null,
    });
    res.json({ success: true });
  } catch (err) {
    console.error('PATCH /assignments/profile/:player_id error:', err);
    res.status(500).json({ error: 'Failed to update profile' });
  }
});

module.exports = router;
