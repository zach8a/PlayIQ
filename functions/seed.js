// ── Firestore Seed Script ─────────────────────────────────────────
// Run once: node seed.js
// Requires: GOOGLE_APPLICATION_CREDENTIALS env var pointing to a service account key
// OR run via: firebase emulators:start and set FIRESTORE_EMULATOR_HOST
//
// Usage:
//   1. Download service account key from Firebase Console → Project Settings → Service Accounts
//   2. GOOGLE_APPLICATION_CREDENTIALS=./serviceAccountKey.json node seed.js

const { db, auth } = require('./firebase');
const { v4: uuid } = require('uuid');

async function seed() {
  console.log('🌱 Seeding Firestore...\n');

  // ── Check if already seeded ──────────────────────────────────────
  const usersSnap = await db.collection('users').limit(1).get();
  if (!usersSnap.empty) {
    console.log('⚠️  Already seeded (users collection has data). Skipping.');
    return;
  }

  // ── Demo users ───────────────────────────────────────────────────
  const demoUsers = [
    { username: 'coach_smith',   password: 'coach123',  role: 'coach' },
    { username: 'coach_johnson', password: 'coach123',  role: 'coach' },
    { username: 'qb_mahomes',    password: 'player123', role: 'player', position: 'QB', jersey_number: '15' },
    { username: 'wr_hill',       password: 'player123', role: 'player', position: 'WR', jersey_number: '10' },
    { username: 'rb_jones',      password: 'player123', role: 'player', position: 'RB', jersey_number: '23' },
    { username: 'te_kelce',      password: 'player123', role: 'player', position: 'TE', jersey_number: '87' },
    { username: 'ol_brown',      password: 'player123', role: 'player', position: 'OL', jersey_number: '77' },
    { username: 'dl_clark',      password: 'player123', role: 'player', position: 'DL', jersey_number: '94' },
    { username: 'lb_white',      password: 'player123', role: 'player', position: 'LB', jersey_number: '52' },
  ];

  const userMap = {}; // username → { uid, ...profile }

  for (const u of demoUsers) {
    const email = `${u.username}@playiq.app`;
    try {
      // Create Firebase Auth user
      const record = await auth.createUser({ email, password: u.password, displayName: u.username });
      const profile = {
        uid: record.uid,
        username: u.username,
        role: u.role,
        position: u.position || null,
        jersey_number: u.jersey_number || null,
        created_at: new Date().toISOString(),
      };
      await db.collection('users').doc(record.uid).set(profile);
      userMap[u.username] = profile;
      console.log(`✓ User: ${u.username} (${record.uid})`);
    } catch (err) {
      // User may already exist in Firebase Auth — try to fetch
      if (err.code === 'auth/email-already-exists') {
        const existing = await auth.getUserByEmail(email);
        const snap = await db.collection('users').doc(existing.uid).get();
        userMap[u.username] = snap.exists ? snap.data() : { uid: existing.uid, username: u.username, role: u.role };
        console.log(`~ User already exists: ${u.username}`);
      } else {
        console.error(`✗ Failed to create ${u.username}:`, err.message);
      }
    }
  }

  const coachSmith   = userMap['coach_smith'];
  const coachJohnson = userMap['coach_johnson'];
  const players      = demoUsers.filter(u => u.role === 'player').map(u => userMap[u.username]);

  // ── Plays ────────────────────────────────────────────────────────
  const playsData = [
    { title: 'HB Dive',           category: 'offense', diagram_name: 'hb-dive',        description: 'A power run play where the halfback takes a handoff and runs directly between the guards. The offensive line must create a push off the line of scrimmage. Both guards and the center double-team the nose tackle, while the fullback leads through the hole to block the linebacker. Key: HB must hit the hole fast and north-south.' },
    { title: 'PA Flood Right',    category: 'offense', diagram_name: 'pa-flood-right', description: 'A play-action pass where the QB fakes a handoff to draw linebackers, then looks to flood the right side of the field with three receivers. The TE runs a seam route up the middle, the WR1 runs a corner route to the back of the end zone, and the WR2 runs a flat route. Read: TE seam first, corner second, flat as checkdown.' },
    { title: 'Cover 2 Zone',      category: 'defense', diagram_name: 'cover2',         description: 'A two-deep safety zone coverage. The two safeties split the deep field in half, each responsible for their side. The four cornerbacks and linebackers cover underneath zones. The CBs play the flats, linebackers cover the hooks/curls. Weakness: seam routes and deep corners between the CB and Safety.' },
    { title: 'Four Verticals',    category: 'offense', diagram_name: 'four-verticals', description: 'An aggressive pass play sending all four eligible receivers on deep vertical (go) routes. Forces the defense to respect the entire field. The QB reads the safeties — if Cover 2, attack the seams. If Cover 1, find the 1-on-1 matchup. Great against prevent defense. Requires strong offensive line for extended protection.' },
    { title: 'Zone Blitz 3-3-5', category: 'defense', diagram_name: 'zone-blitz',     description: 'A hybrid defensive package with three down linemen, three linebackers, and five defensive backs. One linebacker blitzes while another drops into coverage, disguising the pressure. The three DL must create a push with fewer players. DBs play a combination of man and zone.' },
    { title: 'Spread Option',     category: 'offense', diagram_name: 'spread-option',  description: 'QB lines up in shotgun with four wide receivers spread across the field. At the snap, QB reads the defensive end — if the DE crashes on the RB, QB keeps and runs. If the DE stays, QB hands off. Creates a numbers advantage by optioning off a defender.' },
    { title: 'Red Zone Fade',     category: 'offense', diagram_name: 'fade-route',     description: 'A single-receiver route designed for the end zone. The WR lines up on the outside, releases off the line with an inside jab-step, then fades to the back corner. QB throws to the back shoulder high. Receiver must use body to shield the CB. Timing and placement are critical.' },
    { title: 'Tampa 2',           category: 'defense', diagram_name: 'tampa2',         description: 'A variation of Cover 2 where the middle linebacker drops deep down the seam to take away middle routes, creating a three-deep look. The two safeties each take a deep half, while the MLB covers the deep middle third. CBs and remaining LBs cover underneath. Requires athletic MLB with good coverage skills.' },
  ];

  const playIds = {};
  for (const play of playsData) {
    const doc = await db.collection('plays').add({ ...play, image_url: `/api/plays/image/${play.diagram_name}`, created_at: new Date().toISOString() });
    playIds[play.diagram_name] = doc.id;
    console.log(`✓ Play: ${play.title}`);
  }

  // ── Questions (question bank) ────────────────────────────────────
  const questionsData = [
    { question: 'In the HB Dive, what is the primary responsibility of the guards and center?', option_a: 'Pull and lead block', option_b: 'Double-team the nose tackle', option_c: 'Pass protect', option_d: 'Chip the defensive end', correct_answer: 'B', category: 'offense', difficulty: 'easy' },
    { question: 'What direction should the HB run on an HB Dive?', option_a: 'Bounce outside', option_b: 'North-south through the hole', option_c: 'Diagonal cutback', option_d: 'Sweep left', correct_answer: 'B', category: 'offense', difficulty: 'easy' },
    { question: 'What is the first read for the QB on the PA Flood Right?', option_a: 'Flat route', option_b: 'Corner route', option_c: 'TE seam route', option_d: 'Slant route', correct_answer: 'C', category: 'offense', difficulty: 'medium' },
    { question: 'What is the purpose of the play-action fake?', option_a: 'To gain rushing yards', option_b: 'To draw linebackers forward and open passing lanes', option_c: 'To allow the QB to scramble', option_d: 'To confuse the defensive line', correct_answer: 'B', category: 'offense', difficulty: 'medium' },
    { question: 'In Cover 2, how many safeties cover the deep field?', option_a: 'One', option_b: 'Two', option_c: 'Three', option_d: 'Zero', correct_answer: 'B', category: 'defense', difficulty: 'easy' },
    { question: 'What is the primary weakness of Cover 2 zone defense?', option_a: 'Short flat routes', option_b: 'Seam routes and deep corners', option_c: 'Run plays', option_d: 'Screen passes', correct_answer: 'B', category: 'defense', difficulty: 'medium' },
    { question: 'In Cover 2, what coverage do cornerbacks typically play?', option_a: 'Deep half coverage', option_b: 'Man coverage on WR1', option_c: 'Flat zones', option_d: 'Blitz coverage', correct_answer: 'C', category: 'defense', difficulty: 'medium' },
    { question: 'Against Cover 2, where should the QB target on Four Verticals?', option_a: 'The flat routes', option_b: 'The seams with inside receivers', option_c: 'The outside receivers on go routes', option_d: 'The running back checkdown', correct_answer: 'B', category: 'offense', difficulty: 'hard' },
    { question: 'What is the main requirement for Four Verticals to be successful?', option_a: 'A fast running back', option_b: 'Strong offensive line for extended protection', option_c: 'A mobile quarterback', option_d: 'Two tight ends', correct_answer: 'B', category: 'offense', difficulty: 'medium' },
    { question: 'In the 3-3-5 Zone Blitz, how many defensive backs are on the field?', option_a: 'Three', option_b: 'Four', option_c: 'Five', option_d: 'Six', correct_answer: 'C', category: 'defense', difficulty: 'easy' },
    { question: 'What is the key to disguising the Zone Blitz?', option_a: 'Having three down linemen', option_b: 'One linebacker blitzes while another drops into coverage', option_c: 'All linebackers blitzing', option_d: 'Safeties blitzing', correct_answer: 'B', category: 'defense', difficulty: 'hard' },
    { question: 'In the Shotgun Spread Option, when should the QB keep the ball?', option_a: 'Always keep it', option_b: 'When the defensive end crashes on the RB', option_c: 'When the defensive end stays wide', option_d: 'When there are no open receivers', correct_answer: 'B', category: 'offense', difficulty: 'medium' },
    { question: 'What advantage does the Spread Option create?', option_a: 'A numbers advantage by optioning off a defender', option_b: 'More rushing yards', option_c: 'Better pass protection', option_d: 'Confusion in the secondary', correct_answer: 'A', category: 'offense', difficulty: 'medium' },
    { question: 'What initial move should the WR make on a Fade Route?', option_a: 'Release outside immediately', option_b: 'Jab step inside to create separation', option_c: 'Run a quick slant first', option_d: 'Sprint straight upfield', correct_answer: 'B', category: 'offense', difficulty: 'medium' },
    { question: 'Where should the QB throw the ball on a Fade Route?', option_a: 'Low and inside', option_b: 'To the back shoulder / outside shoulder high', option_c: 'Leading the receiver across the field', option_d: 'Short of the receiver', correct_answer: 'B', category: 'offense', difficulty: 'medium' },
    { question: 'What makes Tampa 2 different from standard Cover 2?', option_a: 'Extra safety in the box', option_b: 'MLB drops deep to cover the middle seam', option_c: 'CBs play man coverage', option_d: 'Only one safety deep', correct_answer: 'B', category: 'defense', difficulty: 'hard' },
    { question: 'In Tampa 2, how many deep zones are covered?', option_a: 'One', option_b: 'Two', option_c: 'Three', option_d: 'Four', correct_answer: 'C', category: 'defense', difficulty: 'hard' },
    { question: 'How many yards is a first down?', option_a: '5 yards', option_b: '8 yards', option_c: '10 yards', option_d: '15 yards', correct_answer: 'C', category: 'general', difficulty: 'easy' },
    { question: 'What is a safety worth in football?', option_a: '1 point', option_b: '2 points', option_c: '3 points', option_d: '6 points', correct_answer: 'B', category: 'general', difficulty: 'easy' },
    { question: 'How many players are on the field for one team at a time?', option_a: '9', option_b: '10', option_c: '11', option_d: '12', correct_answer: 'C', category: 'general', difficulty: 'easy' },
    { question: 'What does "red zone" refer to in football?', option_a: 'The 50-yard line area', option_b: "Inside the opponent's 20-yard line", option_c: 'The end zone', option_d: 'The hash marks', correct_answer: 'B', category: 'general', difficulty: 'medium' },
    { question: 'A quarterback sneak is most effective in which situation?', option_a: 'Third and long', option_b: 'Short yardage / fourth and inches', option_c: 'Two-minute drill', option_d: 'First and 10', correct_answer: 'B', category: 'general', difficulty: 'medium' },
    { question: 'What is the purpose of a two-point conversion?', option_a: 'To add a field goal attempt', option_b: 'To gain 2 points instead of kicking a PAT', option_c: 'To reset the play clock', option_d: 'To challenge a ruling', correct_answer: 'B', category: 'general', difficulty: 'easy' },
  ];

  for (const q of questionsData) {
    await db.collection('questions').add({ ...q, created_at: new Date().toISOString() });
  }
  console.log(`✓ ${questionsData.length} questions seeded`);

  // ── Sample posts ─────────────────────────────────────────────────
  const now = Date.now();
  const postsData = [
    { coach_id: coachSmith.uid, coach_name: 'coach_smith', title: '📌 Week 4 Game Plan — Must Read', content: 'Team,\n\nThis week we face a Cover 2 heavy defense. Study the Four Verticals and PA Flood Right plays in detail. The seam routes will be your best friend.\n\nKey points:\n• Attack the middle of the field\n• Motion pre-snap to identify coverage\n• RBs: chip the DE before releasing into the flat\n\nQuiz on offensive concepts is due Friday. Everyone needs to complete it before practice.\n\n— Coach Smith', pinned: true, audience_type: 'all', audience_uids: [], created_at: new Date(now - 86400000).toISOString() },
    { coach_id: coachSmith.uid, coach_name: 'coach_smith', title: 'Film Session Notes — Defensive Coverage', content: "After reviewing last week's film, here are the main takeaways:\n\n1. We're leaving the seam open too often against 2-deep looks\n2. Linebackers need to honor the run fake on PA plays\n3. Our blitz timing on 3rd and medium needs work\n\nReview the Zone Blitz 3-3-5 and Cover 2 study materials. We'll drill these Thursday.\n\n— Coach Smith", pinned: false, audience_type: 'all', audience_uids: [], created_at: new Date(now - 3 * 86400000).toISOString() },
    { coach_id: coachJohnson.uid, coach_name: 'coach_johnson', title: 'Red Zone Efficiency — Focus Area', content: 'Players,\n\nOur red zone scoring rate needs improvement. This week we\'re focusing on:\n\n• Fade routes vs. press coverage\n• HB Dive in short yardage\n• Reading safety rotation before the snap\n\nThe red zone quiz is now assigned. Complete it by Sunday.\n\n— Coach Johnson', pinned: false, audience_type: 'all', audience_uids: [], created_at: new Date(now - 5 * 86400000).toISOString() },
    { coach_id: coachSmith.uid, coach_name: 'coach_smith', title: 'Welcome to PlayIQ — Team Announcement', content: 'Welcome everyone to PlayIQ — our new team learning platform!\n\nUse it to:\n✅ Study plays before practice\n✅ Complete assigned quizzes\n✅ Track your progress on the leaderboard\n\nExpect weekly quizzes assigned through the platform. Your scores count toward position evaluations.\n\nLet\'s get to work. 🏈\n\n— Coach Smith', pinned: false, audience_type: 'all', audience_uids: [], created_at: new Date(now - 10 * 86400000).toISOString() },
  ];

  for (const post of postsData) {
    await db.collection('posts').add({ ...post, file_url: null, file_name: null, file_type: null, file_category: null, file_size: null });
  }
  console.log(`✓ ${postsData.length} posts seeded`);

  // ── Sample quizzes ───────────────────────────────────────────────
  const quiz1Questions = [
    { id: uuid(), question: 'On Four Verticals against Cover 2, which route should the QB attack first?', question_type: 'multiple_choice', option_a: 'The outside go routes', option_b: 'The seam routes between CB and safety', option_c: 'The flat checkdown', option_d: 'The crossing route', correct_answer: 'B', points: 2, reference_image: null },
    { id: uuid(), question: 'What triggers the QB to hand off on the Spread Option?', question_type: 'multiple_choice', option_a: 'The defensive end stays wide', option_b: 'The defensive end crashes on the RB', option_c: 'The linebacker blitzes', option_d: 'The safety rotates', correct_answer: 'B', points: 2, reference_image: null },
    { id: uuid(), question: 'In PA Flood Right, what is the purpose of the play-action fake?', question_type: 'multiple_choice', option_a: 'To gain yards on the ground', option_b: 'To draw linebackers up and open passing lanes', option_c: 'To test the defensive line', option_d: 'To set up the bootleg', correct_answer: 'B', points: 1, reference_image: null },
    { id: uuid(), question: 'Which concept is most dangerous against a 2-deep zone?', question_type: 'multiple_choice', option_a: 'Short flat routes', option_b: 'Quick slants', option_c: 'Vertical seam routes', option_d: 'Outside runs', correct_answer: 'C', points: 2, reference_image: null },
    { id: uuid(), question: "On the Spread Option, what creates the numbers advantage?", question_type: 'multiple_choice', option_a: 'Four wide receivers', option_b: 'Optioning off the defensive end without blocking him', option_c: 'Pre-snap motion', option_d: "The QB's speed", correct_answer: 'B', points: 1, reference_image: null },
  ];

  const quiz2Questions = [
    { id: uuid(), question: 'What is the correct initial release for a WR running a Fade Route?', question_type: 'multiple_choice', option_a: 'Burst outside immediately', option_b: 'Jab inside then fade to the back corner', option_c: 'Run a stem route first', option_d: 'Go straight up the field', correct_answer: 'B', points: 2, reference_image: null },
    { id: uuid(), question: 'Where should the QB deliver the ball on a Fade Route?', question_type: 'multiple_choice', option_a: 'Low and inside to avoid the DB', option_b: 'High and to the back shoulder on the outside', option_c: 'Ahead of the receiver at the pylon', option_d: 'Anywhere the WR can reach', correct_answer: 'B', points: 2, reference_image: null },
    { id: uuid(), question: 'In the HB Dive, what does the fullback do?', question_type: 'multiple_choice', option_a: 'Block the nose tackle', option_b: 'Lead through the hole and block the linebacker', option_c: 'Stay in for pass protection', option_d: 'Release into the flat', correct_answer: 'B', points: 1, reference_image: null },
    { id: uuid(), question: 'What is the most effective way to win a red zone fade against press coverage?', question_type: 'multiple_choice', option_a: 'Use speed to run past the DB', option_b: 'Win with a jab step, shield the DB, and catch at the back corner', option_c: 'Run a double move', option_d: 'Attack the inside shoulder', correct_answer: 'B', points: 2, reference_image: null },
  ];

  const quiz3Questions = [
    { id: uuid(), question: 'In Cover 2, which defender is responsible for the deep right half?', question_type: 'multiple_choice', option_a: 'Free Safety', option_b: 'Right Cornerback', option_c: 'Right Outside Linebacker', option_d: 'Strong Safety', correct_answer: 'D', points: 2, reference_image: null },
    { id: uuid(), question: 'What is the biggest weakness of Cover 2 that offenses exploit?', question_type: 'multiple_choice', option_a: 'The flats', option_b: 'The deep seam between CB and safety', option_c: 'Short curls', option_d: 'The middle hook zone', correct_answer: 'B', points: 2, reference_image: null },
    { id: uuid(), question: 'In Tampa 2, the MLB drops to which zone?', question_type: 'multiple_choice', option_a: 'The flat', option_b: 'The hook/curl zone', option_c: 'The deep middle third', option_d: 'The strong side hook', correct_answer: 'C', points: 2, reference_image: null },
    { id: uuid(), question: 'In a Zone Blitz, when a linebacker blitzes, what does another LB typically do?', question_type: 'multiple_choice', option_a: 'Also blitz', option_b: 'Drop into coverage in place of the blitzing LB', option_c: 'Stay in his zone', option_d: 'Cover man-to-man', correct_answer: 'B', points: 1, reference_image: null },
  ];

  const quizzesToSeed = [
    { coach_id: coachSmith.uid, coach_name: 'coach_smith', title: 'Offensive Schemes — Week 4', description: "Review of Four Verticals, PA Flood, and Spread Option concepts for this week's game plan.", due_date: new Date(now + 3 * 86400000).toISOString(), max_attempts: 1, assign_to: 'all', questions: quiz1Questions, created_at: new Date(now - 2 * 86400000).toISOString() },
    { coach_id: coachJohnson.uid, coach_name: 'coach_johnson', title: 'Red Zone Concepts', description: 'Fade routes, HB Dive, and red zone decision making.', due_date: new Date(now + 7 * 86400000).toISOString(), max_attempts: 1, assign_to: 'all', questions: quiz2Questions, created_at: new Date(now - 5 * 86400000).toISOString() },
    { coach_id: coachSmith.uid, coach_name: 'coach_smith', title: 'Defensive Coverage Basics', description: 'Cover 2, Tampa 2, and Zone Blitz fundamentals.', due_date: new Date(now - 2 * 86400000).toISOString(), max_attempts: 1, assign_to: 'all', questions: quiz3Questions, created_at: new Date(now - 8 * 86400000).toISOString() },
  ];

  const quizIds = [];
  for (const quiz of quizzesToSeed) {
    const q = { ...quiz, question_count: quiz.questions.length };
    const ref = await db.collection('quizzes').add(q);
    quizIds.push(ref.id);
    console.log(`✓ Quiz: ${quiz.title}`);

    // Notify all players
    for (const player of players) {
      if (!player?.uid) continue;
      await db.collection('notifications').doc(player.uid).collection('items').add({
        type: 'quiz', related_id: ref.id, read_status: false, created_at: new Date().toISOString(),
      });
    }
  }

  // ── Sample submissions (some players completed quiz 3) ────────────
  const quiz3Id = quizIds[2];
  const submitters = [
    { player: userMap['qb_mahomes'], score: 7, total: 8, pct: 87.5 },
    { player: userMap['wr_hill'],    score: 8, total: 8, pct: 100  },
    { player: userMap['te_kelce'],   score: 6, total: 8, pct: 75   },
  ];

  for (const { player, score, total, pct } of submitters) {
    if (!player?.uid) continue;
    const quiz3 = quizzesToSeed[2];
    const answers = quiz3.questions.map(q => ({
      question_id: q.id,
      selected_answer: q.correct_answer,
      is_correct: true,
      drawing_data: null,
      manual_grade: null,
      manual_notes: null,
    }));
    await db.collection('submissions').add({
      quiz_id: quiz3Id, player_id: player.uid, player_name: player.username,
      quiz_title: quiz3.title, score, total_points: total, percentage: pct,
      completed_at: new Date(now - 3 * 86400000).toISOString(), answers,
    });
  }
  console.log('✓ Sample submissions seeded');

  // ── Sample quiz-bank results ────────────────────────────────────
  const resultsSeed = [
    { username: 'qb_mahomes', score: 18, total_questions: 20, percentage: 90, category: 'general' },
    { username: 'qb_mahomes', score: 15, total_questions: 20, percentage: 75, category: 'offense' },
    { username: 'wr_hill',    score: 16, total_questions: 20, percentage: 80, category: 'general' },
    { username: 'wr_hill',    score: 19, total_questions: 20, percentage: 95, category: 'defense' },
    { username: 'rb_jones',   score: 14, total_questions: 20, percentage: 70, category: 'general' },
    { username: 'rb_jones',   score: 17, total_questions: 20, percentage: 85, category: 'offense' },
    { username: 'te_kelce',   score: 20, total_questions: 20, percentage: 100, category: 'general' },
    { username: 'te_kelce',   score: 18, total_questions: 20, percentage: 90, category: 'defense' },
    { username: 'ol_brown',   score: 12, total_questions: 20, percentage: 60, category: 'general' },
    { username: 'dl_clark',   score: 16, total_questions: 20, percentage: 80, category: 'defense' },
    { username: 'lb_white',   score: 13, total_questions: 20, percentage: 65, category: 'offense' },
  ];
  for (const r of resultsSeed) {
    const player = userMap[r.username];
    if (!player?.uid) continue;
    await db.collection('results').add({
      user_id: player.uid, username: r.username, score: r.score,
      total_questions: r.total_questions, percentage: r.percentage, category: r.category,
      date: new Date(now - Math.floor(Math.random() * 10) * 86400000).toISOString(),
    });
  }
  console.log(`✓ ${resultsSeed.length} quiz-bank results seeded`);

  console.log('\n✅ Seeding complete!');
}

seed().catch(err => { console.error('Seed failed:', err); process.exit(1); });
