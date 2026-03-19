# 🎮 DECA — The 10 Puzzle · Full-Stack Server

A fully-fledged online mobile game with global leaderboard, persistent player profiles, and real-time score tracking.

---

## Architecture

```
Browser (HTML5 Game)
       │
       │  REST API (JSON)
       ▼
Express.js Server  ──►  PostgreSQL
   - Player mgmt           - players table
   - Score submit          - scores table
   - Leaderboard           - indices for fast ranking
   - Static files
```

**Single server** serves both the API and the frontend — no separate frontend host needed, no CORS complexity.

---

## API Reference

| Method | Route | Auth | Description |
|--------|-------|------|-------------|
| GET | `/health` | — | Server + DB health check |
| POST | `/api/players` | — | Register or retrieve player |
| GET | `/api/players/:id` | — | Get profile + global rank |
| PUT | `/api/players/:id/name` | ✅ | Rename player |
| POST | `/api/scores` | ✅ | Submit game score |
| GET | `/api/leaderboard` | — | Top 100 global + your entry |
| GET | `/api/leaderboard/around/:id` | — | 5 players above + below you |

**Auth:** Send `X-Player-Id: <your-uuid>` header on authenticated routes.

---

## Option A — Deploy to Railway (Recommended, Free Tier Available)

Railway is the easiest path: it provisions PostgreSQL automatically and injects `DATABASE_URL`.

### Steps

1. **Create a Railway account** at [railway.app](https://railway.app)

2. **Install Railway CLI** (optional but useful):
   ```bash
   npm install -g @railway/cli
   railway login
   ```

3. **Create a new project** on Railway dashboard → **New Project** → **Deploy from GitHub repo**
   - Or via CLI: `railway init` in the `deca-server` folder

4. **Add a PostgreSQL database**:
   - In your Railway project → **+ New** → **Database** → **PostgreSQL**
   - Railway automatically injects `DATABASE_URL` into your service

5. **Set environment variables** in Railway dashboard → your service → **Variables**:
   ```
   NODE_ENV=production
   PORT=3000
   ```
   `DATABASE_URL` is injected automatically — no action needed.

6. **Deploy**:
   - Push to GitHub and Railway auto-deploys, OR
   - Via CLI: `railway up` from the `deca-server` folder

7. **Get your URL**: Railway dashboard → your service → **Settings** → **Domains** → **Generate Domain**

8. **Test it**: Visit `https://your-app.up.railway.app/health` — should return `{"status":"ok","db":"connected"}`

9. **Play**: Visit `https://your-app.up.railway.app` — the game loads, registers your player, and all scores go to the global leaderboard.

---

## Option B — Deploy to Render (Free Tier)

Render has a free tier but the server sleeps after 15 minutes of inactivity (first request after sleep takes ~30s).

1. **Create a Render account** at [render.com](https://render.com)

2. **Push this folder to a GitHub repo**

3. **New Web Service** → connect your repo → Render auto-detects `render.yaml`

4. Click **Apply** — Render creates both the PostgreSQL database and the web service automatically

5. Your URL: `https://deca-game.onrender.com`

---

## Option C — Local Development with Docker

Run the full stack (server + PostgreSQL) locally in two commands:

```bash
# Start everything
docker-compose up

# Game is live at:
# http://localhost:3000
```

To stop: `docker-compose down`
To wipe the database and start fresh: `docker-compose down -v`

---

## Option D — Local Development without Docker

**Prerequisites:** Node.js 18+, PostgreSQL 14+ running locally

```bash
# 1. Install dependencies
npm install

# 2. Create your local database
createdb deca

# 3. Configure environment
cp .env.example .env
# Edit .env and set DATABASE_URL=postgres://postgres:YOUR_PASSWORD@localhost:5432/deca

# 4. Start the server (schema is created automatically on first run)
npm run dev

# 5. Open the game
open http://localhost:3000
```

---

## Environment Variables

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `DATABASE_URL` | ✅ Yes | — | PostgreSQL connection string |
| `PORT` | No | `3000` | Server port |
| `NODE_ENV` | No | `development` | Set to `production` when deploying |
| `ALLOWED_ORIGIN` | No | `*` | CORS allowed origin (set to your domain in prod) |

---

## Database Schema

```sql
players
  id           UUID PRIMARY KEY
  display_id   VARCHAR(20) UNIQUE    -- "DECA-A1B2-C3D4"
  name         VARCHAR(32)           -- Player username
  avatar_color VARCHAR(10)           -- Hex color
  best_score   INTEGER               -- All-time best
  games_played INTEGER
  total_score  BIGINT
  created_at   TIMESTAMPTZ
  updated_at   TIMESTAMPTZ

scores
  id           SERIAL PRIMARY KEY
  player_id    UUID REFERENCES players(id) ON DELETE CASCADE
  score        INTEGER
  moves        INTEGER
  time_seconds INTEGER
  played_at    TIMESTAMPTZ
```

The schema is created automatically on server startup — no manual migration needed.

---

## Testing the API

```bash
# Health check
curl https://your-app.up.railway.app/health

# Register a player
curl -X POST https://your-app.up.railway.app/api/players \
  -H "Content-Type: application/json" \
  -d '{"id":"550e8400-e29b-41d4-a716-446655440000","displayId":"DECA-550E-8400","name":"TestPlayer","avatarColor":"#00E5FF"}'

# Submit a score
curl -X POST https://your-app.up.railway.app/api/scores \
  -H "Content-Type: application/json" \
  -H "X-Player-Id: 550e8400-e29b-41d4-a716-446655440000" \
  -d '{"score":1200,"moves":47,"time":183}'

# View leaderboard
curl https://your-app.up.railway.app/api/leaderboard
```

---

## Project Structure

```
deca-server/
├── server.js          Express API + static serving
├── db.js              PostgreSQL pool + schema init
├── public/
│   └── index.html     Game frontend (calls API)
├── package.json
├── Dockerfile
├── docker-compose.yml  Local dev
├── railway.json        Railway deploy config
├── render.yaml         Render deploy config
├── .env.example        Environment variable template
└── README.md
```
