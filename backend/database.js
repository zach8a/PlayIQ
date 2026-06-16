const initSqlJs = require('sql.js');
const bcrypt = require('bcryptjs');
const fs = require('fs');
const path = require('path');

const DB_PATH = path.join(__dirname, 'playiq.db');
let sqlDb = null;
let db = null;

// ── Persistence ───────────────────────────────────────────────────
function saveDb() {
  if (!sqlDb) return;
  fs.writeFileSync(DB_PATH, Buffer.from(sqlDb.export()));
}

// ── better-sqlite3 compatible wrapper ────────────────────────────
function makeDb(rawDb) {
  return {
    exec(sql) { rawDb.run(sql); saveDb(); },
    prepare(sql) {
      return {
        get(...params) {
          const stmt = rawDb.prepare(sql);
          const flat = params.flat();
          if (flat.length) stmt.bind(flat);
          const row = stmt.step() ? stmt.getAsObject() : undefined;
          stmt.free();
          return row;
        },
        all(...params) {
          const rows = [];
          const stmt = rawDb.prepare(sql);
          const flat = params.flat();
          if (flat.length) stmt.bind(flat);
          while (stmt.step()) rows.push(stmt.getAsObject());
          stmt.free();
          return rows;
        },
        run(...params) {
          const stmt = rawDb.prepare(sql);
          const flat = params.flat();
          if (flat.length) stmt.bind(flat);
          stmt.step();
          stmt.free();
          saveDb();
        },
        runGetId(...params) {
          const stmt = rawDb.prepare(sql);
          const flat = params.flat();
          if (flat.length) stmt.bind(flat);
          stmt.step();
          // Capture BEFORE free/saveDb — both reset last_insert_rowid in sql.js
          const idRes = rawDb.exec('SELECT last_insert_rowid() as id');
          const lastId = idRes[0]?.values[0][0];
          stmt.free();
          saveDb();
          return lastId;
        },
      };
    },
    lastInsertRowId() { return rawDb.exec('SELECT last_insert_rowid() as id')[0]?.values[0][0]; },
  };
}

// ── Init ──────────────────────────────────────────────────────────
async function initializeDatabase() {
  const SQL = await initSqlJs();
  const rawDb = fs.existsSync(DB_PATH)
    ? new SQL.Database(fs.readFileSync(DB_PATH))
    : new SQL.Database();

  sqlDb = rawDb;
  db = makeDb(rawDb);

  rawDb.run(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL,
      role TEXT DEFAULT 'player',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS plays (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      image_url TEXT,
      category TEXT DEFAULT 'offense',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS questions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      play_id INTEGER,
      question TEXT NOT NULL,
      option_a TEXT NOT NULL, option_b TEXT NOT NULL,
      option_c TEXT NOT NULL, option_d TEXT NOT NULL,
      correct_answer TEXT NOT NULL,
      category TEXT DEFAULT 'general',
      difficulty TEXT DEFAULT 'medium'
    );
    CREATE TABLE IF NOT EXISTS results (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      score INTEGER NOT NULL,
      total_questions INTEGER NOT NULL,
      percentage REAL NOT NULL,
      category TEXT DEFAULT 'general',
      date DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS posts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      coach_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      pinned INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (coach_id) REFERENCES users(id)
    );
    CREATE TABLE IF NOT EXISTS quizzes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      coach_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      description TEXT,
      due_date DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (coach_id) REFERENCES users(id)
    );
    CREATE TABLE IF NOT EXISTS quiz_questions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      quiz_id INTEGER NOT NULL,
      question TEXT NOT NULL,
      option_a TEXT NOT NULL, option_b TEXT NOT NULL,
      option_c TEXT NOT NULL, option_d TEXT NOT NULL,
      correct_answer TEXT NOT NULL,
      points INTEGER DEFAULT 1,
      FOREIGN KEY (quiz_id) REFERENCES quizzes(id)
    );
    CREATE TABLE IF NOT EXISTS assignments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      quiz_id INTEGER NOT NULL,
      player_id INTEGER,
      assigned_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (quiz_id) REFERENCES quizzes(id),
      FOREIGN KEY (player_id) REFERENCES users(id)
    );
    CREATE TABLE IF NOT EXISTS submissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      quiz_id INTEGER NOT NULL,
      player_id INTEGER NOT NULL,
      score INTEGER NOT NULL,
      total_points INTEGER NOT NULL,
      percentage REAL NOT NULL,
      completed_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (quiz_id) REFERENCES quizzes(id),
      FOREIGN KEY (player_id) REFERENCES users(id)
    );
    CREATE TABLE IF NOT EXISTS playbook (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      coach_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      description TEXT DEFAULT '',
      week_label TEXT DEFAULT '',
      file_name TEXT,
      stored_name TEXT,
      file_type TEXT,
      file_category TEXT,
      file_size INTEGER,
      pinned INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (coach_id) REFERENCES users(id)
    );
    CREATE TABLE IF NOT EXISTS submission_answers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      submission_id INTEGER NOT NULL,
      question_id INTEGER NOT NULL,
      selected_answer TEXT NOT NULL,
      is_correct INTEGER NOT NULL,
      FOREIGN KEY (submission_id) REFERENCES submissions(id),
      FOREIGN KEY (question_id) REFERENCES quiz_questions(id)
    );
  `);
  // Draw-play migrations (safe on existing DBs — columns silently skipped if present)
  for (const sql of [
    `ALTER TABLE quiz_questions ADD COLUMN question_type TEXT DEFAULT 'multiple_choice'`,
    `ALTER TABLE quiz_questions ADD COLUMN reference_image TEXT`,
    `ALTER TABLE submission_answers ADD COLUMN drawing_data TEXT`,
    `ALTER TABLE submission_answers ADD COLUMN manual_grade INTEGER`,
    `ALTER TABLE submission_answers ADD COLUMN manual_notes TEXT`,
  ]) { try { rawDb.run(sql); } catch(e) { /* already exists */ } }

  // v3 migrations: notifications, likes, post file attachments
  for (const sql of [
    `CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      type TEXT NOT NULL,
      related_id INTEGER NOT NULL,
      read_status INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id)
    )`,
    `CREATE TABLE IF NOT EXISTS likes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      post_id INTEGER NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(user_id, post_id),
      FOREIGN KEY (user_id) REFERENCES users(id),
      FOREIGN KEY (post_id) REFERENCES posts(id)
    )`,
    `ALTER TABLE posts ADD COLUMN file_name TEXT`,
    `ALTER TABLE posts ADD COLUMN stored_name TEXT`,
    `ALTER TABLE posts ADD COLUMN file_type TEXT`,
    `ALTER TABLE posts ADD COLUMN file_category TEXT`,
    `ALTER TABLE posts ADD COLUMN file_size INTEGER`,
  ]) { try { rawDb.run(sql); } catch(e) { /* already exists */ } }

  // v4 migrations: profile fields, attempt limits, playbook views
  for (const sql of [
    `ALTER TABLE users ADD COLUMN position TEXT`,
    `ALTER TABLE users ADD COLUMN jersey_number TEXT`,
    `ALTER TABLE quizzes ADD COLUMN max_attempts INTEGER DEFAULT 1`,
    `CREATE TABLE IF NOT EXISTS playbook_views (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      playbook_id INTEGER NOT NULL,
      duration_seconds INTEGER DEFAULT 0,
      viewed_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id),
      FOREIGN KEY (playbook_id) REFERENCES playbook(id)
    )`,
    `CREATE TABLE IF NOT EXISTS free_response_answers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      submission_answer_id INTEGER NOT NULL,
      response_text TEXT,
      FOREIGN KEY (submission_answer_id) REFERENCES submission_answers(id)
    )`,
  ]) { try { rawDb.run(sql); } catch(e) { /* already exists */ } }

  // v5 migrations: targeted post audience
  for (const sql of [
    `ALTER TABLE posts ADD COLUMN audience_type TEXT DEFAULT 'all'`,
    `CREATE TABLE IF NOT EXISTS post_audience (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      post_id INTEGER NOT NULL,
      player_id INTEGER NOT NULL,
      FOREIGN KEY (post_id) REFERENCES posts(id),
      FOREIGN KEY (player_id) REFERENCES users(id)
    )`,
  ]) { try { rawDb.run(sql); } catch(e) { /* already exists */ } }

  // v6 migrations: playbook categories + post audience metadata
  for (const sql of [
    `ALTER TABLE playbook ADD COLUMN play_category TEXT DEFAULT 'General'`,
    `ALTER TABLE posts ADD COLUMN audience_positions TEXT`,
  ]) { try { rawDb.run(sql); } catch(e) { /* already exists */ } }

  // v7 migrations: scouting reports
  for (const sql of [
    `CREATE TABLE IF NOT EXISTS scouting_reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      coach_id INTEGER NOT NULL,
      player_name TEXT NOT NULL,
      title TEXT NOT NULL,
      template_type TEXT NOT NULL DEFAULT 'basic',
      content TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (coach_id) REFERENCES users(id)
    )`,
  ]) { try { rawDb.run(sql); } catch(e) { /* already exists */ } }

  // v8 migrations: engagement tracking
  for (const sql of [
    `CREATE TABLE IF NOT EXISTS config (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS engagement (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      date TEXT NOT NULL,
      section TEXT NOT NULL,
      seconds INTEGER NOT NULL DEFAULT 0,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(user_id, date, section),
      FOREIGN KEY (user_id) REFERENCES users(id)
    )`,
  ]) { try { rawDb.run(sql); } catch(e) { /* already exists */ } }

  // v9 migrations: flashcard system
  for (const sql of [
    `CREATE TABLE IF NOT EXISTS flashcard_sets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      coach_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      source_type TEXT NOT NULL DEFAULT 'custom',
      card_count INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (coach_id) REFERENCES users(id)
    )`,
    `CREATE TABLE IF NOT EXISTS flashcards (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      set_id INTEGER NOT NULL,
      front_image_url TEXT,
      front_label TEXT,
      back_text TEXT NOT NULL,
      order_index INTEGER DEFAULT 0,
      FOREIGN KEY (set_id) REFERENCES flashcard_sets(id)
    )`,
  ]) { try { rawDb.run(sql); } catch(e) { /* already exists */ } }

  // v10: add back_image_url to flashcards (idempotent)
  try { rawDb.run(`ALTER TABLE flashcards ADD COLUMN back_image_url TEXT`); } catch(e) { /* already exists */ }

  // v11 — team codes + coach-player linking
  try { rawDb.run(`ALTER TABLE users ADD COLUMN team_code TEXT`); } catch(e) { /* already exists */ }
  try { rawDb.run(`ALTER TABLE users ADD COLUMN coach_id INTEGER REFERENCES users(id)`); } catch(e) { /* already exists */ }
  // Generate team_code for all existing coaches that don't have one
  const _coaches = db.prepare("SELECT id FROM users WHERE role='coach' AND (team_code IS NULL OR team_code='')").all();
  for (const c of _coaches) {
    let _code, _exists;
    do {
      _code = Math.random().toString(36).substring(2,8).toUpperCase();
      _exists = db.prepare("SELECT id FROM users WHERE team_code=?").get(_code);
    } while(_exists);
    db.prepare("UPDATE users SET team_code=? WHERE id=?").run(_code, c.id);
  }
  // Link existing players to first coach (so seed data still works)
  const _firstCoach = db.prepare("SELECT id FROM users WHERE role='coach' ORDER BY id LIMIT 1").get();
  if (_firstCoach) {
    db.prepare("UPDATE users SET coach_id=? WHERE role='player' AND coach_id IS NULL").run(_firstCoach.id);
  }

  saveDb();
  seedData();
}

function getDb() { return db; }
function getRawDb() { return sqlDb; }

// ── Seed ─────────────────────────────────────────────────────────
function seedData() {
  const count = db.prepare('SELECT COUNT(*) as c FROM users').get();
  if (count && count.c > 0) return;

  // Users
  const insertUser = db.prepare('INSERT INTO users (username, password, role) VALUES (?, ?, ?)');
  const users = [
    ['coach_smith', 'coach123', 'coach'],
    ['coach_johnson', 'coach123', 'coach'],
    ['qb_mahomes', 'player123', 'player'],
    ['wr_hill', 'player123', 'player'],
    ['rb_jones', 'player123', 'player'],
    ['te_kelce', 'player123', 'player'],
    ['ol_brown', 'player123', 'player'],
    ['dl_clark', 'player123', 'player'],
    ['lb_white', 'player123', 'player'],
  ];
  for (const [u, p, r] of users) insertUser.run(u, bcrypt.hashSync(p, 10), r);

  // Plays
  const insertPlay = db.prepare('INSERT INTO plays (title, description, image_url, category) VALUES (?, ?, ?, ?)');
  const plays = [
    ['HB Dive', 'A power run play where the halfback takes a handoff and runs directly between the guards. The offensive line must create a push off the line of scrimmage. Both guards and the center double-team the nose tackle, while the fullback leads through the hole to block the linebacker. Key: HB must hit the hole fast and north-south.', '/api/plays/image/hb-dive', 'offense'],
    ['PA Flood Right', 'A play-action pass where the QB fakes a handoff to draw linebackers, then looks to flood the right side of the field with three receivers. The TE runs a seam route up the middle, the WR1 runs a corner route to the back of the end zone, and the WR2 runs a flat route. Read: TE seam first, corner second, flat as checkdown.', '/api/plays/image/pa-flood-right', 'offense'],
    ['Cover 2 Zone Defense', 'A two-deep safety zone coverage. The two safeties split the deep field in half, each responsible for their side. The four cornerbacks and linebackers cover underneath zones. The CBs play the flats, linebackers cover the hooks/curls. Weakness: seam routes and deep corners between the CB and Safety.', '/api/plays/image/cover2', 'defense'],
    ['Four Verticals', 'An aggressive pass play sending all four eligible receivers on deep vertical (go) routes. Forces the defense to respect the entire field. The QB reads the safeties — if Cover 2, attack the seams. If Cover 1, find the 1-on-1 matchup. Great against prevent defense. Requires strong offensive line for extended protection.', '/api/plays/image/four-verticals', 'offense'],
    ['Zone Blitz 3-3-5', 'A hybrid defensive package with three down linemen, three linebackers, and five defensive backs. One linebacker blitzes while another drops into coverage, disguising the pressure. The three DL must create a push with fewer players. DBs play a combination of man and zone.', '/api/plays/image/zone-blitz', 'defense'],
    ['Shotgun Spread Option', 'QB lines up in shotgun with four wide receivers spread across the field. At the snap, QB reads the defensive end — if the DE crashes on the RB, QB keeps and runs. If the DE stays, QB hands off. Creates a numbers advantage by optioning off a defender.', '/api/plays/image/spread-option', 'offense'],
    ['Red Zone Fade Route', 'A single-receiver route designed for the end zone. The WR lines up on the outside, releases off the line with an inside jab-step, then fades to the back corner. QB throws to the back shoulder high. Receiver must use body to shield the CB. Timing and placement are critical.', '/api/plays/image/fade-route', 'offense'],
    ['Tampa 2 Coverage', 'A variation of Cover 2 where the middle linebacker drops deep down the seam to take away middle routes, creating a three-deep look. The two safeties each take a deep half, while the MLB covers the deep middle third. CBs and remaining LBs cover underneath. Requires athletic MLB with good coverage skills.', '/api/plays/image/tampa2', 'defense'],
  ];
  for (const p of plays) insertPlay.run(...p);

  // General questions (for open quiz)
  const insertQ = db.prepare('INSERT INTO questions (play_id, question, option_a, option_b, option_c, option_d, correct_answer, category, difficulty) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
  const questions = [
    [1,'In the HB Dive, what is the primary responsibility of the guards and center?','Pull and lead block','Double-team the nose tackle','Pass protect','Chip the defensive end','B','offense','easy'],
    [1,'What direction should the HB run on an HB Dive?','Bounce outside','North-south through the hole','Diagonal cutback','Sweep left','B','offense','easy'],
    [2,'What is the first read for the QB on the PA Flood Right?','Flat route','Corner route','TE seam route','Slant route','C','offense','medium'],
    [2,'What is the purpose of the play-action fake?','To gain rushing yards','To draw linebackers forward and open passing lanes','To allow the QB to scramble','To confuse the defensive line','B','offense','medium'],
    [3,'In Cover 2, how many safeties cover the deep field?','One','Two','Three','Zero','B','defense','easy'],
    [3,'What is the primary weakness of Cover 2 zone defense?','Short flat routes','Seam routes and deep corners','Run plays','Screen passes','B','defense','medium'],
    [3,'In Cover 2, what coverage do cornerbacks typically play?','Deep half coverage','Man coverage on WR1','Flat zones','Blitz coverage','C','defense','medium'],
    [4,'Against Cover 2, where should the QB target on Four Verticals?','The flat routes','The seams with inside receivers','The outside receivers on go routes','The running back checkdown','B','offense','hard'],
    [4,'What is the main requirement for Four Verticals to be successful?','A fast running back','Strong offensive line for extended protection','A mobile quarterback','Two tight ends','B','offense','medium'],
    [5,'In the 3-3-5 Zone Blitz, how many defensive backs are on the field?','Three','Four','Five','Six','C','defense','easy'],
    [5,'What is the key to disguising the Zone Blitz?','Having three down linemen','One linebacker blitzes while another drops into coverage','All linebackers blitzing','Safeties blitzing','B','defense','hard'],
    [6,'In the Shotgun Spread Option, when should the QB keep the ball?','Always keep it','When the defensive end crashes on the RB','When the defensive end stays wide','When there are no open receivers','B','offense','medium'],
    [6,'What advantage does the Spread Option create?','A numbers advantage by optioning off a defender','More rushing yards','Better pass protection','Confusion in the secondary','A','offense','medium'],
    [7,'What initial move should the WR make on a Fade Route?','Release outside immediately','Jab step inside to create separation','Run a quick slant first','Sprint straight upfield','B','offense','medium'],
    [7,'Where should the QB throw the ball on a Fade Route?','Low and inside','To the back shoulder / outside shoulder high','Leading the receiver across the field','Short of the receiver','B','offense','medium'],
    [8,'What makes Tampa 2 different from standard Cover 2?','Extra safety in the box','MLB drops deep to cover the middle seam','CBs play man coverage','Only one safety deep','B','defense','hard'],
    [8,'In Tampa 2, how many deep zones are covered?','One','Two','Three','Four','C','defense','hard'],
    [null,'How many yards is a first down?','5 yards','8 yards','10 yards','15 yards','C','general','easy'],
    [null,'What is a safety worth in football?','1 point','2 points','3 points','6 points','B','general','easy'],
    [null,'How many players are on the field for one team at a time?','9','10','11','12','C','general','easy'],
    [null,'What does "red zone" refer to in football?','The 50-yard line area','Inside the opponents 20-yard line','The end zone','The hash marks','B','general','medium'],
    [null,'A quarterback sneak is most effective in which situation?','Third and long','Short yardage / fourth and inches','Two-minute drill','First and 10','B','general','medium'],
    [null,'What is the purpose of a two-point conversion?','To add a field goal attempt','To gain 2 points instead of kicking a PAT','To reset the play clock','To challenge a ruling','B','general','easy'],
  ];
  for (const q of questions) insertQ.run(...q);

  // Sample results (open quiz history)
  const ires = sqlDb.prepare("INSERT INTO results (user_id, score, total_questions, percentage, category, date) VALUES (?, ?, ?, ?, ?, datetime('now', ?))");
  [[3,18,20,90,'general','-8 days'],[3,15,20,75,'offense','-6 days'],[4,16,20,80,'general','-7 days'],
   [4,19,20,95,'defense','-5 days'],[5,14,20,70,'general','-8 days'],[5,17,20,85,'offense','-4 days'],
   [6,20,20,100,'general','-9 days'],[6,18,20,90,'defense','-3 days'],[7,12,20,60,'general','-7 days'],
   [8,16,20,80,'defense','-6 days'],[9,13,20,65,'offense','-5 days']].forEach(r => { ires.bind(r); ires.step(); ires.reset(); });
  ires.free();

  // Sample posts (coach_id=1 = coach_smith, coach_id=2 = coach_johnson)
  const ipost = db.prepare('INSERT INTO posts (coach_id, title, content, pinned, created_at) VALUES (?, ?, ?, ?, ?)');
  const posts = [
    [1, '📌 Week 4 Game Plan — Must Read', 'Team,\n\nThis week we face a Cover 2 heavy defense. Study the Four Verticals and PA Flood Right plays in detail. The seam routes will be your best friend.\n\nKey points:\n• Attack the middle of the field\n• Motion pre-snap to identify coverage\n• RBs: chip the DE before releasing into the flat\n\nQuiz on offensive concepts is due Friday. Everyone needs to complete it before practice.\n\n— Coach Smith', 1, new Date(Date.now() - 1 * 86400000).toISOString()],
    [1, 'Film Session Notes — Defensive Coverage', 'After reviewing last week\'s film, here are the main takeaways:\n\n1. We\'re leaving the seam open too often against 2-deep looks\n2. Linebackers need to honor the run fake on PA plays\n3. Our blitz timing on 3rd and medium needs work\n\nReview the Zone Blitz 3-3-5 and Cover 2 study materials. We\'ll drill these Thursday.\n\n— Coach Smith', 0, new Date(Date.now() - 3 * 86400000).toISOString()],
    [2, 'Red Zone Efficiency — Focus Area', 'Players,\n\nOur red zone scoring rate needs improvement. This week we\'re focusing on:\n\n• Fade routes vs. press coverage\n• HB Dive in short yardage\n• Reading safety rotation before the snap\n\nThe red zone quiz is now assigned. Complete it by Sunday.\n\n— Coach Johnson', 0, new Date(Date.now() - 5 * 86400000).toISOString()],
    [1, 'Welcome to PlayIQ — Team Announcement', 'Welcome everyone to PlayIQ — our new team learning platform!\n\nUse it to:\n✅ Study plays before practice\n✅ Complete assigned quizzes\n✅ Track your progress on the leaderboard\n\nExpect weekly quizzes assigned through the platform. Your scores count toward position evaluations.\n\nLet\'s get to work. 🏈\n\n— Coach Smith', 0, new Date(Date.now() - 10 * 86400000).toISOString()],
  ];
  for (const p of posts) ipost.run(...p);

  // Sample coach-built quizzes
  const iquiz = sqlDb.prepare('INSERT INTO quizzes (coach_id, title, description, due_date, created_at) VALUES (?, ?, ?, ?, ?)');

  const quiz1Due = new Date(Date.now() + 3 * 86400000).toISOString();
  const quiz2Due = new Date(Date.now() + 7 * 86400000).toISOString();
  const quiz3Due = new Date(Date.now() - 2 * 86400000).toISOString(); // already past due

  iquiz.bind([1, 'Offensive Schemes — Week 4', 'Review of Four Verticals, PA Flood, and Spread Option concepts for this week\'s game plan.', quiz1Due, new Date(Date.now() - 2 * 86400000).toISOString()]);
  iquiz.step(); iquiz.reset();
  const quiz1Id = sqlDb.exec('SELECT last_insert_rowid() as id')[0].values[0][0];

  iquiz.bind([2, 'Red Zone Concepts', 'Fade routes, HB Dive, and red zone decision making.', quiz2Due, new Date(Date.now() - 5 * 86400000).toISOString()]);
  iquiz.step(); iquiz.reset();
  const quiz2Id = sqlDb.exec('SELECT last_insert_rowid() as id')[0].values[0][0];

  iquiz.bind([1, 'Defensive Coverage Basics', 'Cover 2, Tampa 2, and Zone Blitz fundamentals.', quiz3Due, new Date(Date.now() - 8 * 86400000).toISOString()]);
  iquiz.step(); iquiz.reset();
  const quiz3Id = sqlDb.exec('SELECT last_insert_rowid() as id')[0].values[0][0];
  iquiz.free();

  // Quiz questions for quiz 1
  const iqq = db.prepare('INSERT INTO quiz_questions (quiz_id, question, option_a, option_b, option_c, option_d, correct_answer, points) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  const qqData = [
    [quiz1Id,'On Four Verticals against Cover 2, which route should the QB attack first?','The outside go routes','The seam routes between CB and safety','The flat checkdown','The crossing route','B',2],
    [quiz1Id,'What triggers the QB to hand off on the Spread Option?','The defensive end stays wide','The defensive end crashes on the RB','The linebacker blitzes','The safety rotates','B',2],
    [quiz1Id,'In PA Flood Right, what is the purpose of the play-action fake?','To gain yards on the ground','To draw linebackers up and open passing lanes','To test the defensive line','To set up the bootleg','B',1],
    [quiz1Id,'Which concept is most dangerous against a 2-deep zone?','Short flat routes','Quick slants','Vertical seam routes','Outside runs','C',2],
    [quiz1Id,'On the Spread Option, what creates the numbers advantage?','Four wide receivers','Optioning off the defensive end without blocking him','Pre-snap motion','The QB\'s speed','B',1],
    [quiz2Id,'What is the correct initial release for a WR running a Fade Route?','Burst outside immediately','Jab inside then fade to the back corner','Run a stem route first','Go straight up the field','B',2],
    [quiz2Id,'Where should the QB deliver the ball on a Fade Route?','Low and inside to avoid the DB','High and to the back shoulder on the outside','Ahead of the receiver at the pylon','Anywhere the WR can reach','B',2],
    [quiz2Id,'In the HB Dive, what does the fullback do?','Block the nose tackle','Lead through the hole and block the linebacker','Stay in for pass protection','Release into the flat','B',1],
    [quiz2Id,'What is the most effective way to win a red zone fade against press coverage?','Use speed to run past the DB','Win with a jab step, shield the DB, and catch at the back corner','Run a double move','Attack the inside shoulder','B',2],
    [quiz3Id,'In Cover 2, which defender is responsible for the deep right half?','Free Safety','Right Cornerback','Right Outside Linebacker','Strong Safety','D',2],
    [quiz3Id,'What is the biggest weakness of Cover 2 that offenses exploit?','The flats','The deep seam between CB and safety','Short curls','The middle hook zone','B',2],
    [quiz3Id,'In Tampa 2, the MLB drops to which zone?','The flat','The hook/curl zone','The deep middle third','The strong side hook','C',2],
    [quiz3Id,'In a Zone Blitz, when a linebacker blitzes, what does another LB typically do?','Also blitz','Drop into coverage in place of the blitzing LB','Stay in his zone','Cover man-to-man','B',1],
  ];
  for (const q of qqData) iqq.run(...q);

  // Assign quizzes to all players (player_id = null means all players)
  const iassign = db.prepare('INSERT INTO assignments (quiz_id, player_id) VALUES (?, ?)');
  iassign.run(quiz1Id, null); // all players
  iassign.run(quiz2Id, null); // all players
  iassign.run(quiz3Id, null); // all players

  // Sample submissions (some players completed quiz 3)
  const playersWhoSubmitted = [
    [3, quiz3Id, 7, 8, 87.5],  // qb_mahomes
    [4, quiz3Id, 8, 8, 100],   // wr_hill
    [6, quiz3Id, 6, 8, 75],    // te_kelce
  ];
  const isub = sqlDb.prepare("INSERT INTO submissions (quiz_id, player_id, score, total_points, percentage, completed_at) VALUES (?, ?, ?, ?, ?, datetime('now', ?))");
  for (const [pid, qid, score, total, pct] of playersWhoSubmitted) {
    isub.bind([qid, pid, score, total, pct, '-3 days']);
    isub.step(); isub.reset();
  }
  isub.free();

  saveDb();
  console.log('✅ Database seeded with sample data (v2)');
}

module.exports = { getDb, getRawDb, initializeDatabase };
