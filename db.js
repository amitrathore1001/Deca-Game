'use strict';
const { Pool } = require('pg');

// ── Connection pool ──────────────────────────────────────────────────────────
// Railway / Render inject DATABASE_URL automatically.
// For local dev, set it in .env (see .env.example).
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.NODE_ENV === 'production'
    ? { rejectUnauthorized: false }   // Required for Railway/Render managed Postgres
    : false
});

pool.on('error', (err) => {
  console.error('Unexpected PostgreSQL pool error:', err.message);
});

// ── Schema ───────────────────────────────────────────────────────────────────
// Called once on server start. CREATE TABLE IF NOT EXISTS is idempotent —
// safe to run every deploy with zero data loss.
async function initSchema() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS players (
      id           UUID PRIMARY KEY,
      display_id   VARCHAR(20)  NOT NULL UNIQUE,
      name         VARCHAR(32)  NOT NULL DEFAULT 'Player',
      avatar_color VARCHAR(10)  NOT NULL DEFAULT '#00E5FF',
      best_score   INTEGER      NOT NULL DEFAULT 0,
      games_played INTEGER      NOT NULL DEFAULT 0,
      total_score  BIGINT       NOT NULL DEFAULT 0,
      created_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
      updated_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS scores (
      id           SERIAL PRIMARY KEY,
      player_id    UUID         NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      score        INTEGER      NOT NULL,
      moves        INTEGER      NOT NULL DEFAULT 0,
      time_seconds INTEGER      NOT NULL DEFAULT 0,
      played_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW()
    );

    -- Indices for fast leaderboard queries
    CREATE INDEX IF NOT EXISTS idx_players_best_score ON players(best_score DESC);
    CREATE INDEX IF NOT EXISTS idx_scores_player_id   ON scores(player_id);
    CREATE INDEX IF NOT EXISTS idx_scores_played_at   ON scores(played_at DESC);

    -- Auto-update updated_at on players row change
    CREATE OR REPLACE FUNCTION touch_updated_at()
    RETURNS TRIGGER LANGUAGE plpgsql AS $$
    BEGIN NEW.updated_at = NOW(); RETURN NEW; END;
    $$;

    DROP TRIGGER IF EXISTS trg_players_updated_at ON players;
    CREATE TRIGGER trg_players_updated_at
      BEFORE UPDATE ON players
      FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
  `);
  console.log('✅ Database schema ready');
}

// ── Query helper ─────────────────────────────────────────────────────────────
async function query(sql, params = []) {
  const client = await pool.connect();
  try {
    return await client.query(sql, params);
  } finally {
    client.release();
  }
}

// ── Health check ─────────────────────────────────────────────────────────────
async function ping() {
  const result = await query('SELECT 1 AS ok');
  return result.rows[0].ok === 1;
}

module.exports = { pool, query, initSchema, ping };
