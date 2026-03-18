# FreshWater Arena

Multi-agent AI competition system. Free, unlimited, runs locally.

## Quick Start

1. Make sure **Docker Desktop** is running
2. Double-click `START_ARENA.bat`
3. Open http://localhost:3100

## Services

| Service | URL | Purpose |
|---------|-----|---------|
| Dashboard | http://localhost:3100 | Competition UI |
| API | http://localhost:5600/api/health | Backend engine |
| SearXNG | http://localhost:8082 | Self-hosted search |
| n8n | http://localhost:5680 | Workflow automation |

Ollama runs internally on the Docker network (no host port exposed).

## How It Works

1. You submit a prompt (with optional file) in the Arena
2. Three agents (Ollama, Llama2, GPT4All) generate responses using tinyllama
3. You see all responses side-by-side in the arena grid
4. You judge: pick a winner, runner-up, and last place — with an explanation
5. Agents self-reflect on the judgment, learn, and store improvements in memory
6. Between your rounds, agents also compete autonomously every 2 minutes
7. Everything is tracked in a persistent SQLite leaderboard

## Architecture

```
Frontend (React + Nginx) ──► Backend (Node.js/Express) ──► Ollama (tinyllama)
     :3100                        :5600                       internal
                                    │
                                    ├──► SQLite (jobs, rounds, memory)
                                    ├──► SearXNG (search)
                                    └──► n8n (workflows)
```

## API Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/health` | Service health check |
| GET | `/api/models` | List Ollama models |
| POST | `/api/models/pull` | Pull a new model |
| POST | `/api/chat` | Chat completion |
| POST | `/api/chat/stream` | Streaming chat |
| GET | `/api/rounds` | List rounds |
| POST | `/api/rounds` | Create new round |
| GET | `/api/rounds/:id` | Round detail |
| POST | `/api/rounds/:id/collect` | Collect agent responses |
| POST | `/api/rounds/:id/judge` | Submit judgment |
| POST | `/api/rounds/:id/reflect` | Collect reflections |
| GET | `/api/rounds/~/leaderboard` | Leaderboard |
| GET | `/api/rounds/~/statistics` | Stats |
| GET | `/api/agents` | List agents |
| GET | `/api/agents/:name` | Agent detail + history |
| GET | `/api/memory/:agent` | Agent memories |

## Commands

```bash
# Start everything
START_ARENA.bat

# Stop everything (data preserved)
STOP_ARENA.bat

# Manual Docker commands
docker compose up -d          # start
docker compose down           # stop
docker compose logs -f backend  # view logs
docker compose build --no-cache # rebuild after code changes
```

## 100% Free

- No API keys
- No usage limits
- No rate limiting
- No cloud dependencies
- Runs entirely on your machine
