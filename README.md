# 🏈 PlayIQ — Football Intelligence Platform

A full-stack web app for football players to study plays, take quizzes, and track performance.

## Quick Start (One Command)

```bash
cd /Users/zacharyochoa/PlayIQ
./start.sh
```

Then open **http://localhost:3001** in your browser.

---

## Manual Setup

```bash
cd PlayIQ/backend
npm install
node server.js
```

Open http://localhost:3001

---

## Demo Accounts

| Role   | Username      | Password    |
|--------|---------------|-------------|
| Coach  | coach_smith   | coach123    |
| Player | qb_mahomes    | player123   |
| Player | wr_hill       | player123   |
| Player | te_kelce      | player123   |
| Player | rb_jones      | player123   |

---

## Features

- **Login Page** — JWT authentication, demo account quick-fill
- **Player Dashboard** — Stats summary, recent quiz history, category breakdown
- **Study Page** — 8 plays (offense + defense) with SVG diagrams and detailed descriptions
- **Quiz Page** — Multiple choice, auto-graded, category filter, review wrong answers
- **Leaderboard** — Ranked by avg score with podium for top 3
- **Coach Dashboard** — All player rankings, team stats, recent activity, category performance

## Project Structure

```
PlayIQ/
├── backend/
│   ├── server.js          # Express server
│   ├── database.js        # SQLite (sql.js) init + seeding
│   ├── routes/
│   │   ├── auth.js        # Login, JWT middleware
│   │   ├── plays.js       # Study materials + SVG diagrams
│   │   ├── quiz.js        # Questions, submit, history, stats
│   │   └── leaderboard.js # Rankings + coach dashboard
│   └── package.json
├── frontend/
│   ├── index.html         # Login
│   ├── dashboard.html     # Player dashboard
│   ├── study.html         # Study plays
│   ├── quiz.html          # Quiz + results
│   ├── leaderboard.html   # Leaderboard
│   ├── coach.html         # Coach dashboard
│   ├── css/styles.css     # Dark theme, responsive
│   └── js/api.js          # Shared API client + helpers
├── start.sh               # One-command start
└── README.md
```

## API Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | /api/auth/login | Login |
| GET | /api/auth/me | Current user |
| GET | /api/plays | All study plays |
| GET | /api/plays/image/:name | SVG play diagrams |
| GET | /api/quiz/questions | Fetch quiz questions |
| POST | /api/quiz/submit | Submit answers + grade |
| GET | /api/quiz/history | User's quiz history |
| GET | /api/quiz/stats | User stats by category |
| GET | /api/leaderboard | Player rankings |
| GET | /api/leaderboard/coach | Full coach data |

## Database Tables

- **users** — id, username, password (bcrypt), role (player/coach)
- **plays** — id, title, description, image_url, category
- **questions** — id, play_id, question, options A-D, correct_answer, category, difficulty
- **results** — id, user_id, score, total_questions, percentage, category, date
