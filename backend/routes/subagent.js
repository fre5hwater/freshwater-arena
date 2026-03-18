const express = require('express');
const router = express.Router();
const SubagentOrchestrator = require('../services/subagent');
const logger = require('../services/logger');
const { setHumanBusy } = require('../services/autonomous');

// POST /api/subagent/run — Spawn subagents for a complex task
router.post('/run', async (req, res) => {
  const { task, useSearch = true } = req.body;
  if (!task) return res.status(400).json({ success: false, error: 'task is required' });

  const db = req.app.locals.db;
  const orchestrator = new SubagentOrchestrator(db);
  const AgentMemory = require('../services/agentMemory');
  const memory = new AgentMemory(db);

  setHumanBusy(true);
  try {
    const result = await orchestrator.run(task, { useSearch, memory });
    res.json({ success: true, ...result });
  } catch (err) {
    logger.error('subagent', 'api_error', { error: err.message });
    res.status(500).json({ success: false, error: err.message });
  } finally {
    setHumanBusy(false);
  }
});

// GET /api/subagent/runs — List recent subagent runs
router.get('/runs', (req, res) => {
  const db = req.app.locals.db;
  const orchestrator = new SubagentOrchestrator(db);
  const limit = parseInt(req.query.limit) || 20;
  res.json({ success: true, runs: orchestrator.listRuns(limit) });
});

// GET /api/subagent/runs/:id — Get a specific run's details
router.get('/runs/:id', (req, res) => {
  const db = req.app.locals.db;
  const orchestrator = new SubagentOrchestrator(db);
  const run = orchestrator.getRun(req.params.id);
  if (!run) return res.status(404).json({ success: false, error: 'Run not found' });

  // Parse JSON fields
  try { run.subtasks = JSON.parse(run.subtasks); } catch { run.subtasks = []; }
  try { run.results = JSON.parse(run.results); } catch { run.results = []; }

  res.json({ success: true, run });
});

module.exports = router;
