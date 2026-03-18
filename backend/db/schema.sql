-- FreshWater Arena Database Schema

-- Job queue for resilient task processing
CREATE TABLE IF NOT EXISTS jobs (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    payload TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued',
    result TEXT,
    error TEXT,
    retries INTEGER DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    started_at TEXT,
    completed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status);

-- Competition rounds
CREATE TABLE IF NOT EXISTS rounds (
    id TEXT PRIMARY KEY,
    prompt TEXT NOT NULL,
    file_path TEXT,
    status TEXT NOT NULL DEFAULT 'created',
    mode TEXT NOT NULL DEFAULT 'human',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    judged_at TEXT,
    closed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_rounds_status ON rounds(status);

-- Agent responses per round
CREATE TABLE IF NOT EXISTS responses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    round_id TEXT NOT NULL,
    agent_name TEXT NOT NULL,
    response_text TEXT,
    model_used TEXT,
    duration_ms INTEGER,
    error TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (round_id) REFERENCES rounds(id)
);

CREATE INDEX IF NOT EXISTS idx_responses_round ON responses(round_id);

-- Human judgments
CREATE TABLE IF NOT EXISTS judgments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    round_id TEXT NOT NULL UNIQUE,
    winner TEXT NOT NULL,
    runner_up TEXT NOT NULL,
    last_place TEXT NOT NULL,
    explanation TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (round_id) REFERENCES rounds(id)
);

-- Agent reflections after judgment
CREATE TABLE IF NOT EXISTS reflections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    round_id TEXT NOT NULL,
    agent_name TEXT NOT NULL,
    reflection_text TEXT,
    improvements TEXT,
    questions TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (round_id) REFERENCES rounds(id)
);

CREATE INDEX IF NOT EXISTS idx_reflections_round ON reflections(round_id);

-- Scores (cumulative leaderboard)
CREATE TABLE IF NOT EXISTS scores (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    round_id TEXT NOT NULL,
    agent_name TEXT NOT NULL,
    points INTEGER NOT NULL DEFAULT 0,
    rank INTEGER,
    breakdown TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (round_id) REFERENCES rounds(id)
);

CREATE INDEX IF NOT EXISTS idx_scores_agent ON scores(agent_name);

-- Agent memory — curated knowledge (persistent across rounds)
CREATE TABLE IF NOT EXISTS agent_memory (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    agent_name TEXT NOT NULL,
    round_id TEXT,
    memory_type TEXT NOT NULL DEFAULT 'learned',
    content TEXT NOT NULL,
    embedding BLOB,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_memory_agent ON agent_memory(agent_name);

-- Daily logs — raw capture of everything
CREATE TABLE IF NOT EXISTS daily_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_type TEXT NOT NULL,
    agent_name TEXT,
    round_id TEXT,
    data TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_logs_date ON daily_logs(created_at);

-- Token usage tracking (OpenClaw-style cost monitoring)
CREATE TABLE IF NOT EXISTS token_stats (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_type TEXT NOT NULL DEFAULT 'round',  -- 'round', 'reflection', 'autonomous', 'chat'
    agent_name TEXT,
    round_id TEXT,
    model TEXT NOT NULL,
    prompt_tokens INTEGER NOT NULL DEFAULT 0,
    completion_tokens INTEGER NOT NULL DEFAULT 0,
    total_tokens INTEGER NOT NULL DEFAULT 0,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    attempt INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_token_stats_date ON token_stats(created_at);
CREATE INDEX IF NOT EXISTS idx_token_stats_agent ON token_stats(agent_name);
CREATE INDEX IF NOT EXISTS idx_token_stats_model ON token_stats(model);

-- Agent configuration (per-agent model routing)
CREATE TABLE IF NOT EXISTS agent_config (
    agent_name TEXT PRIMARY KEY,
    model TEXT,
    temperature REAL DEFAULT 0.7,
    max_tokens INTEGER DEFAULT 2048,
    system_prompt TEXT,
    enabled INTEGER DEFAULT 1,
    daily_token_budget INTEGER DEFAULT 0,  -- 0 = unlimited
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Chat conversations (persistent history)
CREATE TABLE IF NOT EXISTS chat_conversations (
    id TEXT PRIMARY KEY,
    agent_name TEXT NOT NULL,
    title TEXT,
    message_count INTEGER DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_chat_conv_updated ON chat_conversations(updated_at DESC);

-- Chat messages
CREATE TABLE IF NOT EXISTS chat_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    conversation_id TEXT NOT NULL,
    role TEXT NOT NULL,           -- 'user', 'assistant', 'error'
    content TEXT NOT NULL,
    model TEXT,
    tokens INTEGER,
    duration_ms INTEGER,
    file_name TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (conversation_id) REFERENCES chat_conversations(id)
);

CREATE INDEX IF NOT EXISTS idx_chat_msg_conv ON chat_messages(conversation_id);

-- Priority task queue (replaces simple job queue)
CREATE TABLE IF NOT EXISTS task_queue (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL,            -- 'round', 'reflection', 'webhook', 'scheduled'
    payload TEXT NOT NULL,
    priority INTEGER DEFAULT 5,    -- 1=urgent (human), 5=normal, 9=background
    status TEXT NOT NULL DEFAULT 'pending',
    source TEXT DEFAULT 'system',  -- 'human', 'autonomous', 'webhook', 'system'
    result TEXT,
    error TEXT,
    retries INTEGER DEFAULT 0,
    max_retries INTEGER DEFAULT 3,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    started_at TEXT,
    completed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_task_queue_status_priority ON task_queue(status, priority ASC, created_at ASC);

-- Goals — mission statement + objectives for goal alignment (Paperclip)
CREATE TABLE IF NOT EXISTS goals (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT,
    priority INTEGER DEFAULT 5,       -- 1=critical, 5=normal, 9=aspirational
    status TEXT DEFAULT 'active',      -- active, completed, paused
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Approval queue — manual gates before high-cost operations (Paperclip)
CREATE TABLE IF NOT EXISTS approval_queue (
    id TEXT PRIMARY KEY,
    action_type TEXT NOT NULL,         -- 'arena_round', 'subagent_run', 'budget_change', 'config_change'
    description TEXT NOT NULL,
    agent_name TEXT,
    estimated_tokens INTEGER DEFAULT 0,
    payload TEXT,                      -- JSON of the original request
    status TEXT DEFAULT 'pending',     -- pending, approved, rejected, expired
    reviewed_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_approval_status ON approval_queue(status);
