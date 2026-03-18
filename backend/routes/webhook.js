const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const Competition = require('../services/competition');
const logger = require('../services/logger');

// --- Inbound Webhook: Trigger a round from external services ---
// POST /api/webhook/trigger
// Body: { prompt, source?, secret? }
router.post('/trigger', (req, res) => {
  const { prompt, source = 'webhook' } = req.body;
  const webhookSecret = process.env.WEBHOOK_SECRET;

  // Validate secret if configured
  if (webhookSecret && req.headers['x-webhook-secret'] !== webhookSecret) {
    logger.warn('webhook', 'unauthorized_trigger', { ip: req.ip });
    return res.status(401).json({ success: false, error: 'Invalid webhook secret' });
  }

  if (!prompt || typeof prompt !== 'string' || prompt.trim().length === 0) {
    return res.status(400).json({ success: false, error: 'prompt is required' });
  }

  const comp = new Competition(req.app.locals.db);
  const round = comp.createRound(prompt.trim(), null, 'webhook');

  logger.webhook('round_triggered', { roundId: round.id, source, promptLength: prompt.length });

  // Kick off collection async — don't block the webhook response
  comp.collectResponses(round.id)
    .then(results => {
      logger.webhook('round_collected', { roundId: round.id, results: results.map(r => ({ agent: r.agent, success: r.success })) });
    })
    .catch(err => {
      logger.error('webhook', 'collect_failed', { roundId: round.id, error: err.message });
    });

  res.json({ success: true, roundId: round.id, status: 'collecting', message: 'Round created and collection started' });
});

// --- Token Stats API ---
// GET /api/webhook/stats/tokens
router.get('/stats/tokens', (req, res) => {
  const db = req.app.locals.db;
  const days = parseInt(req.query.days) || 7;

  const summary = db.prepare(`
    SELECT
      model,
      COUNT(*) as calls,
      SUM(prompt_tokens) as total_prompt_tokens,
      SUM(completion_tokens) as total_completion_tokens,
      SUM(total_tokens) as total_tokens,
      ROUND(AVG(duration_ms)) as avg_duration_ms
    FROM token_stats
    WHERE created_at >= datetime('now', '-' || ? || ' days')
    GROUP BY model
    ORDER BY total_tokens DESC
  `).all(days);

  const byAgent = db.prepare(`
    SELECT
      agent_name,
      model,
      COUNT(*) as calls,
      SUM(total_tokens) as total_tokens,
      ROUND(AVG(duration_ms)) as avg_duration_ms
    FROM token_stats
    WHERE created_at >= datetime('now', '-' || ? || ' days')
    GROUP BY agent_name, model
    ORDER BY total_tokens DESC
  `).all(days);

  const bySession = db.prepare(`
    SELECT
      session_type,
      COUNT(*) as calls,
      SUM(total_tokens) as total_tokens
    FROM token_stats
    WHERE created_at >= datetime('now', '-' || ? || ' days')
    GROUP BY session_type
    ORDER BY total_tokens DESC
  `).all(days);

  const daily = db.prepare(`
    SELECT
      DATE(created_at) as date,
      COUNT(*) as calls,
      SUM(total_tokens) as total_tokens
    FROM token_stats
    WHERE created_at >= datetime('now', '-' || ? || ' days')
    GROUP BY DATE(created_at)
    ORDER BY date DESC
  `).all(days);

  res.json({ success: true, days, summary, byAgent, bySession, daily });
});

// --- Agent Config API ---
// GET /api/webhook/agents/config
router.get('/agents/config', (req, res) => {
  const db = req.app.locals.db;
  const configs = db.prepare(`SELECT * FROM agent_config ORDER BY agent_name`).all();
  res.json({ success: true, configs });
});

// PUT /api/webhook/agents/config/:name
router.put('/agents/config/:name', (req, res) => {
  const db = req.app.locals.db;
  const { name } = req.params;
  const { model, temperature, max_tokens, system_prompt, enabled } = req.body;

  const existing = db.prepare(`SELECT * FROM agent_config WHERE agent_name = ?`).get(name);
  if (!existing) {
    return res.status(404).json({ success: false, error: `Agent ${name} not found` });
  }

  db.prepare(`
    UPDATE agent_config SET
      model = COALESCE(?, model),
      temperature = COALESCE(?, temperature),
      max_tokens = COALESCE(?, max_tokens),
      system_prompt = COALESCE(?, system_prompt),
      enabled = COALESCE(?, enabled),
      updated_at = datetime('now')
    WHERE agent_name = ?
  `).run(model || null, temperature || null, max_tokens || null, system_prompt || null, enabled != null ? (enabled ? 1 : 0) : null, name);

  const updated = db.prepare(`SELECT * FROM agent_config WHERE agent_name = ?`).get(name);
  logger.agent('config_updated', { agent: name, changes: req.body });
  res.json({ success: true, config: updated });
});

// --- Task Queue API ---
// GET /api/webhook/queue
router.get('/queue', (req, res) => {
  const db = req.app.locals.db;
  const limit = parseInt(req.query.limit) || 20;

  const pending = db.prepare(`
    SELECT * FROM task_queue WHERE status = 'pending'
    ORDER BY priority ASC, created_at ASC LIMIT ?
  `).all(limit);

  const recent = db.prepare(`
    SELECT * FROM task_queue WHERE status IN ('completed', 'failed')
    ORDER BY completed_at DESC LIMIT ?
  `).all(limit);

  res.json({ success: true, pending, recent });
});

// --- Ollama Pool Status ---
// GET /api/webhook/pool
router.get('/pool', (req, res) => {
  const ollama = require('../services/ollama');
  res.json({ success: true, servers: ollama.getPoolStatus() });
});

// --- Governance: Agent Budget & Control (Paperclip-inspired) ---
const Governance = require('../services/governance');

// GET /api/webhook/governance — Budget status for all agents
router.get('/governance', (req, res) => {
  const gov = new Governance(req.app.locals.db);
  res.json({ success: true, agents: gov.getAllBudgetStatus() });
});

// PUT /api/webhook/governance/:name — Update agent governance settings
router.put('/governance/:name', (req, res) => {
  const db = req.app.locals.db;
  const { name } = req.params;
  const { enabled, daily_token_budget } = req.body;

  const existing = db.prepare(`SELECT * FROM agent_config WHERE agent_name = ?`).get(name);
  if (!existing) {
    return res.status(404).json({ success: false, error: `Agent ${name} not found` });
  }

  const gov = new Governance(db);
  if (enabled !== undefined) gov.setEnabled(name, enabled);
  if (daily_token_budget !== undefined) gov.setBudget(name, parseInt(daily_token_budget) || 0);

  res.json({ success: true, status: gov.getAllBudgetStatus().find(a => a.agent === name) });
});

// --- Goals: Mission alignment (Paperclip) ---

// GET /api/webhook/governance/goals — List all goals
router.get('/governance/goals', (req, res) => {
  const gov = new Governance(req.app.locals.db);
  res.json({ success: true, goals: gov.getGoals() });
});

// POST /api/webhook/governance/goals — Create a goal
router.post('/governance/goals', (req, res) => {
  const { title, description, priority } = req.body;
  if (!title) return res.status(400).json({ success: false, error: 'title required' });
  const gov = new Governance(req.app.locals.db);
  const goal = gov.createGoal(title, description, priority);
  res.json({ success: true, goal });
});

// PUT /api/webhook/governance/goals/:id — Update a goal
router.put('/governance/goals/:id', (req, res) => {
  const gov = new Governance(req.app.locals.db);
  const goal = gov.updateGoal(req.params.id, req.body);
  if (!goal) return res.status(404).json({ success: false, error: 'Goal not found' });
  res.json({ success: true, goal });
});

// DELETE /api/webhook/governance/goals/:id — Delete a goal
router.delete('/governance/goals/:id', (req, res) => {
  const gov = new Governance(req.app.locals.db);
  const ok = gov.deleteGoal(req.params.id);
  res.json({ success: ok, deleted: ok });
});

// --- Approval Gates (Paperclip) ---

// GET /api/webhook/governance/approvals — List pending + recent approvals
router.get('/governance/approvals', (req, res) => {
  const gov = new Governance(req.app.locals.db);
  res.json({
    success: true,
    pending: gov.getPendingApprovals(),
    recent: gov.getRecentApprovals(20),
  });
});

// POST /api/webhook/governance/approvals — Request approval for an action
router.post('/governance/approvals', (req, res) => {
  const { action_type, description, agent_name, estimated_tokens, payload } = req.body;
  if (!action_type || !description) {
    return res.status(400).json({ success: false, error: 'action_type and description required' });
  }
  const gov = new Governance(req.app.locals.db);
  const approval = gov.requestApproval(action_type, description, agent_name, estimated_tokens, payload);
  res.json({ success: true, approval });
});

// PUT /api/webhook/governance/approvals/:id/approve — Approve an action
router.put('/governance/approvals/:id/approve', (req, res) => {
  const gov = new Governance(req.app.locals.db);
  const approval = gov.approveAction(req.params.id);
  res.json({ success: true, approval });
});

// PUT /api/webhook/governance/approvals/:id/reject — Reject an action
router.put('/governance/approvals/:id/reject', (req, res) => {
  const gov = new Governance(req.app.locals.db);
  const approval = gov.rejectAction(req.params.id);
  res.json({ success: true, approval });
});

// GET /api/webhook/governance/full — Complete governance overview
router.get('/governance/full', (req, res) => {
  const gov = new Governance(req.app.locals.db);
  res.json({ success: true, ...gov.getFullStatus() });
});

module.exports = router;
