'use strict';
require('dotenv').config();

const express      = require('express');
const cors         = require('cors');
const helmet       = require('helmet');
const rateLimit    = require('express-rate-limit');
const path         = require('path');
const { query, initSchema, ping } = require('./db');

const app  = express();
const PORT = process.env.PORT || 3000;

// ── Security & middleware ────────────────────────────────────────────────────
app.use(helmet({
  contentSecurityPolicy: false  // we serve inline scripts in the game HTML
}));
app.use(cors({
  origin: process.env.ALLOWED_ORIGIN || '*',
  methods: ['GET', 'POST', 'PUT']
}));
app.use(express.json({ limit: '16kb' }));

// Rate limiting — per IP
const apiLimiter = rateLimit({
  windowMs: 60 * 1000,   // 1 minute
  max: 120,               // 120 requests/min is plenty for a game
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please slow down.' }
});
app.use('/api', apiLimiter);

// ── Static frontend ──────────────────────────────────────────────────────────
app.use(express.static(path.join(__dirname, 'public')));

// ── Auth helper ──────────────────────────────────────────────────────────────
// Players authenticate by sending their UUID in X-Player-Id header.
// This is low-friction auth suitable for a casual game — no passwords needed.
function getPlayerId(req) {
  const id = req.headers['x-player-id'];
  if (!id || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
    return null;
  }
  return id.toLowerCase();
}

function requireAuth(req, res, next) {
  const id = getPlayerId(req);
  if (!id) return res.status(401).json({ error: 'Missing or invalid X-Player-Id header' });
  req.playerId = id;
  next();
}

// ── Rank helper ──────────────────────────────────────────────────────────────
async function getPlayerRank(playerId) {
  const result = await query(`
    SELECT COUNT(*) + 1 AS rank
    FROM players
    WHERE best_score > (SELECT best_score FROM players WHERE id = $1)
  `, [playerId]);
  return parseInt(result.rows[0]?.rank || 0, 10);
}

// ═══════════════════════════════════════════════════════════════════════════════
//  API ROUTES
// ═══════════════════════════════════════════════════════════════════════════════

// ── GET /health ──────────────────────────────────────────────────────────────
app.get('/health', async (req, res) => {
  try {
    await ping();
    res.json({ status: 'ok', db: 'connected', timestamp: new Date().toISOString() });
  } catch (err) {
    res.status(503).json({ status: 'error', db: 'disconnected', error: err.message });
  }
});

// ── POST /api/players ────────────────────────────────────────────────────────
// Register a new player OR return existing one.
// Idempotent: safe to call on every app launch.
app.post('/api/players', async (req, res) => {
  const { id, displayId, name, avatarColor } = req.body;

  if (!id || !/^[0-9a-f-]{36}$/i.test(id)) {
    return res.status(400).json({ error: 'Invalid player id format' });
  }

  const safeName  = (name  || 'Player').slice(0, 32).trim();
  const safeColor = (avatarColor || '#00E5FF').slice(0, 10);
  const safeDisplay = (displayId || `DECA-${id.slice(0,4).toUpperCase()}-${id.slice(4,8).toUpperCase()}`).slice(0, 20);

  try {
    // Upsert: insert new player, or return existing (ignore conflict on id)
    const result = await query(`
      INSERT INTO players (id, display_id, name, avatar_color)
      VALUES ($1, $2, $3, $4)
      ON CONFLICT (id) DO UPDATE SET updated_at = players.updated_at  -- no-op update to return row
      RETURNING *
    `, [id.toLowerCase(), safeDisplay, safeName, safeColor]);

    const player = result.rows[0];
    const rank   = await getPlayerRank(player.id);

    res.status(201).json({
      player: {
        id:          player.id,
        displayId:   player.display_id,
        name:        player.name,
        avatarColor: player.avatar_color,
        best:        player.best_score,
        gamesPlayed: player.games_played,
        totalScore:  player.total_score,
        rank
      }
    });
  } catch (err) {
    console.error('POST /api/players:', err.message);
    res.status(500).json({ error: 'Failed to register player' });
  }
});

// ── GET /api/players/:id ─────────────────────────────────────────────────────
app.get('/api/players/:id', async (req, res) => {
  try {
    const result = await query('SELECT * FROM players WHERE id = $1', [req.params.id]);
    if (!result.rows.length) return res.status(404).json({ error: 'Player not found' });

    const player = result.rows[0];
    const rank   = await getPlayerRank(player.id);

    res.json({
      player: {
        id:          player.id,
        displayId:   player.display_id,
        name:        player.name,
        avatarColor: player.avatar_color,
        best:        player.best_score,
        gamesPlayed: player.games_played,
        totalScore:  player.total_score,
        rank
      }
    });
  } catch (err) {
    console.error('GET /api/players/:id:', err.message);
    res.status(500).json({ error: 'Failed to fetch player' });
  }
});

// ── PUT /api/players/:id/name ────────────────────────────────────────────────
// Only the player can rename themselves (auth-gated via X-Player-Id)
app.put('/api/players/:id/name', requireAuth, async (req, res) => {
  if (req.playerId !== req.params.id.toLowerCase()) {
    return res.status(403).json({ error: 'You can only update your own username' });
  }

  const name = (req.body.name || '').slice(0, 32).trim();
  if (!name) return res.status(400).json({ error: 'Name cannot be empty' });

  try {
    const result = await query(
      'UPDATE players SET name = $1 WHERE id = $2 RETURNING *',
      [name, req.playerId]
    );
    if (!result.rows.length) return res.status(404).json({ error: 'Player not found' });

    // Also update name on leaderboard (score entries don't store name — joined from players table)
    res.json({ player: { name: result.rows[0].name } });
  } catch (err) {
    console.error('PUT /api/players/:id/name:', err.message);
    res.status(500).json({ error: 'Failed to update name' });
  }
});

// ── POST /api/scores ─────────────────────────────────────────────────────────
// Submit a completed game. Updates player best_score if this is a new high score.
// Returns the player's new global rank.
app.post('/api/scores', requireAuth, async (req, res) => {
  const { score, moves, time } = req.body;

  if (typeof score !== 'number' || score < 0 || score > 1000000) {
    return res.status(400).json({ error: 'Invalid score value' });
  }

  try {
    // Insert score record
    await query(
      'INSERT INTO scores (player_id, score, moves, time_seconds) VALUES ($1, $2, $3, $4)',
      [req.playerId, score, moves || 0, time || 0]
    );

    // Update player stats atomically
    await query(`
      UPDATE players SET
        games_played = games_played + 1,
        total_score  = total_score + $2,
        best_score   = GREATEST(best_score, $2)
      WHERE id = $1
    `, [req.playerId, score]);

    const rank    = await getPlayerRank(req.playerId);
    const isNewBest = (await query(
      'SELECT best_score FROM players WHERE id = $1', [req.playerId]
    )).rows[0]?.best_score === score;

    res.json({ rank, isNewBest });
  } catch (err) {
    console.error('POST /api/scores:', err.message);
    res.status(500).json({ error: 'Failed to submit score' });
  }
});

// ── GET /api/leaderboard ─────────────────────────────────────────────────────
// Returns top 100 players by best_score, plus the requesting player's entry
// if they're outside the top 100.
app.get('/api/leaderboard', async (req, res) => {
  const requesterId = getPlayerId(req);   // optional — not required to view leaderboard

  try {
    const result = await query(`
      SELECT
        id, display_id, name, avatar_color,
        best_score, games_played, total_score,
        RANK() OVER (ORDER BY best_score DESC) AS rank
      FROM players
      WHERE best_score > 0
      ORDER BY best_score DESC
      LIMIT 100
    `);

    const entries = result.rows.map(r => ({
      id:          r.id,
      displayId:   r.display_id,
      name:        r.name,
      avatarColor: r.avatar_color,
      score:       r.best_score,
      gamesPlayed: r.games_played,
      rank:        parseInt(r.rank, 10)
    }));

    // If requester is outside top 100, fetch their entry separately
    let myEntry = null;
    if (requesterId && !entries.find(e => e.id === requesterId)) {
      const me = await query(`
        SELECT
          id, display_id, name, avatar_color,
          best_score, games_played,
          (SELECT COUNT(*) + 1 FROM players p2 WHERE p2.best_score > p.best_score) AS rank
        FROM players p WHERE id = $1
      `, [requesterId]);
      if (me.rows.length && me.rows[0].best_score > 0) {
        const r = me.rows[0];
        myEntry = {
          id: r.id, displayId: r.display_id, name: r.name,
          avatarColor: r.avatar_color, score: r.best_score,
          gamesPlayed: r.games_played, rank: parseInt(r.rank, 10)
        };
      }
    }

    const total = await query('SELECT COUNT(*) FROM players WHERE best_score > 0');

    res.json({
      entries,
      myEntry,
      total: parseInt(total.rows[0].count, 10)
    });
  } catch (err) {
    console.error('GET /api/leaderboard:', err.message);
    res.status(500).json({ error: 'Failed to fetch leaderboard' });
  }
});

// ── GET /api/leaderboard/around/:playerId ────────────────────────────────────
// Returns 5 players above and below the given player for a neighbourhood view.
app.get('/api/leaderboard/around/:playerId', async (req, res) => {
  try {
    const result = await query(`
      WITH ranked AS (
        SELECT
          id, display_id, name, avatar_color, best_score, games_played,
          RANK() OVER (ORDER BY best_score DESC) AS rank
        FROM players WHERE best_score > 0
      ),
      my_rank AS (SELECT rank FROM ranked WHERE id = $1)
      SELECT r.*
      FROM ranked r, my_rank m
      WHERE r.rank BETWEEN GREATEST(1, m.rank - 5) AND m.rank + 5
      ORDER BY r.rank
    `, [req.params.playerId]);

    res.json({
      entries: result.rows.map(r => ({
        id: r.id, displayId: r.display_id, name: r.name,
        avatarColor: r.avatar_color, score: r.best_score,
        gamesPlayed: r.games_played, rank: parseInt(r.rank, 10),
        isMe: r.id === req.params.playerId
      }))
    });
  } catch (err) {
    console.error('GET /api/leaderboard/around:', err.message);
    res.status(500).json({ error: 'Failed to fetch neighbourhood' });
  }
});

// ── SPA fallback: any unknown route serves index.html ───────────────────────
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ── Start ────────────────────────────────────────────────────────────────────
(async () => {
  try {
    await initSchema();
    app.listen(PORT, () => {
      console.log(`🎮 DECA server running on port ${PORT}`);
      console.log(`   ENV: ${process.env.NODE_ENV || 'development'}`);
    });
  } catch (err) {
    console.error('Failed to start server:', err.message);
    process.exit(1);
  }
})();
