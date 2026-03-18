const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const { initDb } = require('./services/database');
const ollama = require('./services/ollama');

const app = express();
const PORT = process.env.PORT || 5000;

// Middleware
app.use(cors());
app.use(express.json({ limit: '50mb' }));

// Ensure data directories
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

// Initialize database
const db = initDb(path.join(DATA_DIR, 'arena.db'));

// Make db available to routes
app.locals.db = db;
app.locals.dataDir = DATA_DIR;
app.locals.uploadsDir = UPLOADS_DIR;

// Routes
app.use('/api', require('./routes/system'));
app.use('/api/chat', require('./routes/chat'));
app.use('/api/rounds', require('./routes/competition'));
app.use('/api/agents', require('./routes/agents'));
app.use('/api/memory', require('./routes/memory'));
app.use('/api/webhook', require('./routes/webhook'));
app.use('/api/subagent', require('./routes/subagent'));
app.use('/api/tools', require('./routes/tools'));

// Global error handler — catches JSON parse errors, unhandled throws, etc.
app.use((err, req, res, _next) => {
  console.error(`[error] ${req.method} ${req.path}:`, err.message);
  const status = err.status || err.statusCode || 500;
  res.status(status).json({
    success: false,
    error: err.type === 'entity.parse.failed' ? 'Invalid JSON in request body' : err.message,
  });
});

// Startup
async function start() {
  // Auto-pull model if configured
  if (process.env.AUTO_PULL_MODEL === 'true') {
    const model = ollama.DEFAULT_MODEL;
    console.log(`[startup] Checking for model: ${model}`);
    try {
      const healthy = await ollama.isHealthy();
      if (healthy) {
        await ollama.ensureModel(model);
        console.log(`[startup] Model ${model} is ready`);
        // Warmup: pre-load model into memory on primary server
        try {
          await ollama.chatCompletion(
            [{ role: 'user', content: 'Hi' }],
            { model, maxTokens: 1, timeout: 60000, agent: 'warmup', agentIndex: 0 }
          );
          console.log(`[startup] Model warmed up on primary server`);
        } catch (e) {
          console.log(`[startup] Warmup deferred: ${e.message}`);
        }
      } else {
        console.log(`[startup] Ollama not ready yet — model will be pulled on first request`);
      }
    } catch (err) {
      console.log(`[startup] Model check deferred: ${err.message}`);
    }
  }

  // Initialize Elo ratings table and shared knowledge
  try {
    const { ensureEloTable } = require('./services/autonomous');
    ensureEloTable(db);
    const AgentMemory = require('./services/agentMemory');
    new AgentMemory(db); // triggers _ensureSharedKnowledge
    console.log(`[startup] Elo ratings + shared knowledge tables ready`);
  } catch (err) {
    console.log(`[startup] Table init note: ${err.message}`);
  }

  // Ensure tinyllama is available for judge
  try {
    const healthy = await ollama.isHealthy();
    if (healthy) {
      await ollama.ensureModel('tinyllama:latest');
      console.log(`[startup] Judge model (tinyllama) ready`);
    }
  } catch (err) {
    console.log(`[startup] Judge model check deferred: ${err.message}`);
  }

  // Start autonomous competition if configured
  const autonomousInterval = parseInt(process.env.AUTONOMOUS_INTERVAL) || 0;
  if (autonomousInterval > 0) {
    const { startAutonomousLoop } = require('./services/autonomous');
    setTimeout(() => {
      startAutonomousLoop(db, autonomousInterval * 1000);
      console.log(`[startup] Autonomous competition running every ${autonomousInterval}s`);
    }, 15000); // Wait 15s for services to stabilize
  }

  // Start Telegram bot if token is configured
  const telegram = require('./services/telegram');
  if (telegram.isEnabled()) {
    telegram.start(db);
    console.log(`[startup] Telegram bot started`);
  } else {
    console.log(`[startup] Telegram bot disabled (no TELEGRAM_BOT_TOKEN)`);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`\n╔══════════════════════════════════════════╗`);
    console.log(`║  IVERSON - Multi-Agent AI System         ║`);
    console.log(`║  http://localhost:${PORT}                    ║`);
    console.log(`║  100% Free • Unlimited • Local           ║`);
    console.log(`╚══════════════════════════════════════════╝\n`);
    console.log(`  Ollama:  ${ollama.OLLAMA_URL}`);
    console.log(`  Model:   ${ollama.DEFAULT_MODEL}`);
    console.log(`  Data:    ${DATA_DIR}\n`);
  });
}

start().catch(err => {
  console.error('[startup] Fatal error:', err);
  process.exit(1);
});
