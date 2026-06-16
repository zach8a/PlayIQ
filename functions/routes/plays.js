const express = require('express');
const router = express.Router();
const { db } = require('../firebase');
const { requireAuth } = require('../middleware/authMiddleware');

// ── SVG Diagram Generation (unchanged from SQLite version) ─────────

function generatePlayDiagram(title, accentColor, routesSvg) {
  const hashmarks = [30,60,90,120,150,180,210,240,270]
    .map(x => `<line x1="${x}" y1="128" x2="${x}" y2="132" stroke="#4a8c3f" stroke-width="1"/>`)
    .join('');
  const oLine = [100,120,140,160,180]
    .map(x => `<rect x="${x-8}" y="118" width="16" height="16" rx="2" fill="${accentColor}" opacity="0.9"/>`)
    .join('');
  const defense = [80,115,150,185,220]
    .map(x => `<circle cx="${x}" cy="95" r="7" fill="none" stroke="#e63946" stroke-width="2"/>`)
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 200" width="300" height="200">
  <rect width="300" height="200" fill="#1a1a2e"/>
  <line x1="0" y1="130" x2="300" y2="130" stroke="#2d5a27" stroke-width="3"/>
  ${hashmarks}
  ${defense}
  ${oLine}
  ${routesSvg}
  <text x="150" y="20" font-family="Arial" font-size="11" fill="white" text-anchor="middle" font-weight="bold">${title}</text>
</svg>`;
}

const ARROW_DEFS = `<defs>
  <marker id="arr" markerWidth="6" markerHeight="6" refX="3" refY="3" orient="auto">
    <path d="M0,0 L6,3 L0,6 Z" fill="#ffd700"/>
  </marker>
</defs>`;

const diagrams = {
  'hb-dive': generatePlayDiagram('HB Dive', '#e63946',
    `<line x1="140" y1="118" x2="140" y2="65" stroke="#ffd700" stroke-width="3"/>
     <polygon points="133,65 147,65 140,50" fill="#ffd700"/>
     <circle cx="140" cy="158" r="10" fill="#ffd700" opacity="0.8"/>
     <text x="140" y="163" font-family="Arial" font-size="9" fill="#1a1a2e" text-anchor="middle" font-weight="bold">HB</text>`),

  'pa-flood-right': generatePlayDiagram('PA Flood Right', '#2d6a4f',
    `${ARROW_DEFS}
     <circle cx="140" cy="155" r="10" fill="#4cc9f0" opacity="0.8"/>
     <text x="140" y="160" font-family="Arial" font-size="9" fill="#1a1a2e" text-anchor="middle" font-weight="bold">QB</text>
     <path d="M 200 118 L 220 85 L 265 72" stroke="#ffd700" stroke-width="2" fill="none" marker-end="url(#arr)"/>
     <path d="M 180 118 L 195 88 L 205 55" stroke="#4cc9f0" stroke-width="2" fill="none" marker-end="url(#arr)"/>
     <path d="M 220 118 L 258 110" stroke="#a8dadc" stroke-width="2" fill="none" marker-end="url(#arr)"/>`),

  'cover2': generatePlayDiagram('Cover 2', '#457b9d',
    `<path d="M 20 55 Q 150 35 280 55" stroke="#4cc9f0" stroke-width="2" fill="none" stroke-dasharray="5,3"/>
     <circle cx="60" cy="55" r="9" fill="#457b9d" opacity="0.9"/>
     <text x="60" y="59" font-family="Arial" font-size="8" fill="white" text-anchor="middle">FS</text>
     <circle cx="240" cy="55" r="9" fill="#457b9d" opacity="0.9"/>
     <text x="240" y="59" font-family="Arial" font-size="8" fill="white" text-anchor="middle">SS</text>
     <path d="M 20 75 Q 70 95 115 78" stroke="#a8dadc" stroke-width="2" fill="none"/>
     <path d="M 280 75 Q 230 95 185 78" stroke="#a8dadc" stroke-width="2" fill="none"/>
     <text x="150" y="115" font-family="Arial" font-size="8" fill="#6b7280" text-anchor="middle">ZONE COVERAGE</text>`),

  'four-verticals': generatePlayDiagram('Four Verticals', '#e63946',
    `${ARROW_DEFS.replace('arr', 'arrV')}
     ${[80,115,180,220].map(x =>
       `<line x1="${x}" y1="118" x2="${x}" y2="38" stroke="#ffd700" stroke-width="2" marker-end="url(#arrV)"/>`
     ).join('')}`),

  'zone-blitz': generatePlayDiagram('Zone Blitz 3-3-5', '#6d2b8c',
    `<path d="M 150 118 L 150 85" stroke="#e63946" stroke-width="3" stroke-dasharray="4,2"/>
     <polygon points="143,85 157,85 150,70" fill="#e63946"/>
     <text x="150" y="68" font-family="Arial" font-size="8" fill="#e63946" text-anchor="middle">BLITZ</text>
     <path d="M 115 95 L 90 110 L 75 145" stroke="#4cc9f0" stroke-width="2" fill="none" stroke-dasharray="3,2"/>
     <text x="75" y="158" font-family="Arial" font-size="7" fill="#4cc9f0" text-anchor="middle">DROPS</text>`),

  'spread-option': generatePlayDiagram('Spread Option', '#f4a261',
    `${ARROW_DEFS}
     <circle cx="140" cy="155" r="10" fill="#f4a261" opacity="0.8"/>
     <text x="140" y="160" font-family="Arial" font-size="9" fill="#1a1a2e" text-anchor="middle" font-weight="bold">QB</text>
     <path d="M 140 155 L 100 140" stroke="#f4a261" stroke-width="2" stroke-dasharray="4,2"/>
     <text x="88" y="143" font-family="Arial" font-size="8" fill="#f4a261">RB</text>
     <path d="M 140 155 L 140 115 L 140 60" stroke="#ffd700" stroke-width="2" fill="none" marker-end="url(#arr)"/>
     ${[60,80,200,220].map(x =>
       `<line x1="${x}" y1="118" x2="${x}" y2="45" stroke="#ffd700" stroke-width="1.5" marker-end="url(#arr)"/>`
     ).join('')}`),

  'fade-route': generatePlayDiagram('Fade Route', '#2d6a4f',
    `<path d="M 75 118 L 58 80 L 38 48" stroke="#ffd700" stroke-width="2.5" fill="none"/>
     <circle cx="36" cy="46" r="4" fill="#ffd700"/>
     <text x="36" y="38" font-family="Arial" font-size="8" fill="#ffd700" text-anchor="middle">FADE</text>
     <circle cx="75" cy="128" r="8" fill="#ffd700" opacity="0.8"/>
     <text x="75" y="132" font-family="Arial" font-size="8" fill="#1a1a2e" text-anchor="middle">WR</text>
     <path d="M 140 160 C 100 130 70 100 45 55" stroke="#4cc9f0" stroke-width="1.5" fill="none" stroke-dasharray="3,3"/>
     <text x="110" y="175" font-family="Arial" font-size="8" fill="#4cc9f0" text-anchor="middle">QB PASS</text>`),

  'tampa2': generatePlayDiagram('Tampa 2', '#457b9d',
    `<path d="M 20 55 Q 150 38 280 55" stroke="#4cc9f0" stroke-width="2" fill="none" stroke-dasharray="5,3"/>
     <circle cx="60" cy="55" r="9" fill="#457b9d" opacity="0.9"/>
     <text x="60" y="59" font-family="Arial" font-size="8" fill="white" text-anchor="middle">FS</text>
     <circle cx="240" cy="55" r="9" fill="#457b9d" opacity="0.9"/>
     <text x="240" y="59" font-family="Arial" font-size="8" fill="white" text-anchor="middle">SS</text>
     <line x1="150" y1="118" x2="150" y2="42" stroke="#a8dadc" stroke-width="2" stroke-dasharray="4,2"/>
     <circle cx="150" cy="40" r="9" fill="#6d2b8c" opacity="0.9"/>
     <text x="150" y="44" font-family="Arial" font-size="8" fill="white" text-anchor="middle">MLB</text>
     <text x="150" y="185" font-family="Arial" font-size="8" fill="#6b7280" text-anchor="middle">3-DEEP COVERAGE</text>`),
};

// GET /api/plays — list plays (optional ?category)
router.get('/', requireAuth, async (req, res) => {
  try {
    const { category } = req.query;
    let snap;
    if (category && category !== 'all') {
      // Requires Firestore index: plays (category ASC, title ASC)
      snap = await db.collection('plays').where('category', '==', category).orderBy('title').get();
    } else {
      snap = await db.collection('plays').orderBy('category').get();
    }
    const plays = snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    res.json(plays);
  } catch (err) {
    console.error('GET /plays error:', err);
    res.status(500).json({ error: 'Failed to fetch plays' });
  }
});

// GET /api/plays/image/:name — serve SVG diagram (pure static, no Firestore)
// Note: must be registered BEFORE /:id
router.get('/image/:name', (req, res) => {
  const svg = diagrams[req.params.name] || generatePlayDiagram('Play Diagram', '#4cc9f0', '');
  res.setHeader('Content-Type', 'image/svg+xml');
  res.send(svg);
});

// GET /api/plays/:id — single play (must come after /image/:name)
router.get('/:id', requireAuth, async (req, res) => {
  try {
    const snap = await db.collection('plays').doc(req.params.id).get();
    if (!snap.exists) return res.status(404).json({ error: 'Play not found' });
    res.json({ id: snap.id, ...snap.data() });
  } catch (err) {
    console.error('GET /plays/:id error:', err);
    res.status(500).json({ error: 'Failed to fetch play' });
  }
});

module.exports = router;
