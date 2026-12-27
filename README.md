# Krikbuzz Live

A production-ready, mobile-first real-time cricket match centre with AI commentary, over predictions, moderated fan chat, and grounded match Q&A.

## Architecture

```mermaid
flowchart LR
  subgraph Client["React 18 + Vite + Tailwind + Zustand PWA (5173)"]
    UI["Sticky Scoreboard + 4 Tabs<br/>(Live Feed / Predict / Chat / Ask AI)"]
    SW["Service Worker + localStorage<br/>(Offline Cache & ?since= Replay)"]
  end

  subgraph Backend["Fastify + ws + TypeScript (3000)"]
    API["REST API + JWT/RBAC<br/>(M1, M2, M4, M5, M6b)"]
    WS["Native ws Hub<br/>(isReplaying + replayBuffer)"]
    SIM["Always-Live 'demo' Simulator<br/>(2.5s interval + clean reset)"]
    AI["Gemini 2.5 Flash<br/>(+ deterministic grounded fallback)"]
  end

  subgraph Infra["Data & Scaling"]
    PG[("PostgreSQL 16<br/>(SELECT ... FOR UPDATE,<br/>UNIQUE constraints)")]
    RD[("Redis 7<br/>(Pub/Sub match:<id>:events<br/>+ INCR/PEXPIRE rate limit)")]
  end

  UI -- "/api/*" --> API
  UI -- "WS /ws?matchId=<id>&since=<seq>" --> WS
  API --> PG
  API --> RD
  API --> AI
  SIM --> PG
  SIM --> RD
  RD -- "Fan-out across 2+ instances" --> WS
```

## Quick Start (Docker Compose)

```bash
cp .env.example .env
# Optional: set GEMINI_API_KEY in .env (works with deterministic grounded fallback if omitted)
docker compose up --build
```

- **Frontend PWA:** [https://krikbuzzlive-olive.vercel.app/](https://krikbuzzlive-olive.vercel.app/)
- **Backend API:** [https://krikbuzz-live-zcj0.onrender.com](https://krikbuzz-live-zcj0.onrender.com)
- **Health Check:** http://localhost:3000/api/health
- **Seeded Admin:** `admin@krikbuzz.live` / `Admin@1234`

## Local Development (Without Docker)

Ensure PostgreSQL and Redis are running, configure `server/.env` (or environment variables), then:

```bash
# Terminal 1 — Backend
cd server
npm install
npm run dev

# Terminal 2 — Frontend
cd client
npm install
npm run dev
```

## Production Build

```bash
npm run build
```

## Automated Contract & Concurrency Tests

With the backend running on `http://127.0.0.1:3000` (and optionally a second instance on `TEST_BASE_URL_2` for multi-instance Redis Pub/Sub verification):

```bash
cd tests
npm install
TEST_BASE_URL=http://127.0.0.1:3000 npm test
```

The test suite verifies:
- `GET /api/health` → `200 { "status": "ok" }`
- Signup (`201`, `409` duplicate, `400` invalid), Login (`200`, `401` bad creds), and `fan` vs `admin` RBAC (`401`/`403`/`201`)
- Strictly monotonic `seq` under concurrent `/simulate` requests
- Exact cricket math (wides & no-balls do not increment legal balls or overs)
- 50 simultaneous WebSocket clients receiving a ball within `< 1000ms`
- Zero-gap, zero-duplicate reconnect replay (`?since=N` concurrent with `N+6`)
- Optional 2-instance Redis Pub/Sub fan-out (`G1`)
- Prediction locking (`409`), duplicate prevention (`409`), and exact `10 / 3 / 0` scoring
- Chat rate limiting (`429` on 6th message in 10s) and AI moderation (`422` on abusive text)
- Grounded "Ask the Match" returning exact DB stats and refusing unanswerable questions
- G2 Innings Summary broadcasting 3 bulleted highlights upon innings end

## Exact API & WebSocket Contract

| Method | Endpoint | Auth | Notes |
|---|---|---|---|
| `GET` | `/api/health` | Public | `200 { "status": "ok" }` |
| `POST` | `/api/auth/signup` | Public | `201 { token, user }` \| `400` \| `409` |
| `POST` | `/api/auth/login` | Public | `200 { token, user }` \| `401` |
| `GET` | `/api/matches` | Public | `200 { matches }` (always includes `demo`) |
| `GET` | `/api/matches/:id/balls?since=<seq>` | Public | `200 { balls }` sorted `seq ASC` |
| `POST` | `/api/matches/:id/simulate` | Admin | `201 { ball }` \| `401` \| `403` |
| `POST` | `/api/matches/:id/predictions` | Fan/Admin | `201 { prediction }` \| `400` \| `409` |
| `GET` | `/api/matches/:id/leaderboard` | Public | `200 { leaderboard }` |
| `GET` | `/api/matches/:id/chat` | Public | `200 { messages }` |
| `POST` | `/api/matches/:id/chat` | Fan/Admin | `201 { message }` \| `422` \| `429` |
| `POST` | `/api/matches/:id/ask` | Public | `200 { answer }` (strictly grounded) |
| `WS` | `/ws?matchId=<id>&since=<seq>` | Public | Lossless replay + real-time fan-out |

## Key Engineering Highlights & Walkthrough Notes

- **Atomic Ball Sequencing (`server/src/cricket/engine.ts`):** Every delivery runs inside a PostgreSQL transaction locking the match row via `SELECT ... FOR UPDATE`, guaranteeing strictly monotonic `seq` numbers and exact cricket state even under simultaneous admin requests.
- **Lossless WebSocket Replay (`server/src/ws/hub.ts`):** New/reconnecting sockets immediately join the match room with `isReplaying = true` and buffer incoming Redis Pub/Sub events while streaming historical rows (`seq > since`) from PostgreSQL, then drain the buffer deduplicating strictly on `msg.seq > highestSentSeq`.
- **Multi-Instance Scaling (`server/src/redis/client.ts`):** All domain events (`ball`, `commentary`, `chat`, `prediction_score`, `innings_summary`, `match_reset`) are published through Redis Pub/Sub (`match:<id>:events`), so multiple Fastify instances deliver identical event streams.
- **Anti-Hallucination AI (`server/src/cricket/stats.ts` + `server/src/ai/gemini.ts`):** Deterministic SQL computes exact batting scorecards, bowling figures, boundaries, extras, fall of wickets, and over totals into `GROUNDED_MATCH_STATS`. Gemini 2.5 Flash runs at `temperature: 0.0` (Q&A) and `0.2` (single-ball commentary) with zero-dependency grounded fallbacks when `GEMINI_API_KEY` is omitted.
- **Bonus Features:** Browser `Notification` API wicket alert toggle, Web Speech API voice input in Ask AI, and offline PWA support (Service Worker + `localStorage` last 50 balls + auto-replay on reconnect).
