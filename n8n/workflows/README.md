# n8n Workflow Setup for FreshWater Arena

## Access n8n
- URL: http://localhost:5680
- User: admin (from .env N8N_USER)
- Password: changeme (from .env N8N_PASSWORD)

## Import Workflows
1. Open n8n at the URL above
2. Go to Workflows → Import from File
3. Import each JSON file in this directory

## Available Workflows

### 1. health-check.json — System Health Monitor
- **Trigger:** Runs every 5 minutes (cron)
- **Action:** Calls /api/health on the backend
- **Alert:** If any service is down, sends a webhook notification

### 2. scheduled-arena.json — Automated Arena Rounds
- **Trigger:** Runs every 2 hours (cron)
- **Action:** Posts a random prompt to /api/webhook/trigger
- **Result:** Automatic competition rounds with no human intervention

### 3. token-alert.json — Budget Overspend Alert
- **Trigger:** Runs every 30 minutes (cron)
- **Action:** Checks /api/webhook/stats/tokens for daily usage
- **Alert:** If any agent exceeds 80% of daily budget, logs a warning

## Backend API Endpoints (for n8n HTTP nodes)
All endpoints use base URL: `http://backend:5000` (internal Docker network)

- `GET /api/health` — System health
- `POST /api/webhook/trigger` — Trigger arena round (body: { prompt })
- `GET /api/webhook/stats/tokens?days=1` — Token usage
- `GET /api/webhook/governance` — Agent budget status
- `GET /api/webhook/pool` — Ollama server pool
- `GET /api/tools/health` — Tool services health
