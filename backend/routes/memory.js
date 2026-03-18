const express = require('express');
const router = express.Router();
const AgentMemory = require('../services/agentMemory');

// Get agent's curated memories
router.get('/:agent', (req, res) => {
  try {
    const memory = new AgentMemory(req.app.locals.db);
    const { agent } = req.params;
    const limit = parseInt(req.query.limit) || 20;

    const memories = memory.getMemories(agent, limit);
    res.json({ success: true, agent, memories });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Search agent memories by keyword
router.get('/:agent/search', (req, res) => {
  try {
    const memory = new AgentMemory(req.app.locals.db);
    const { agent } = req.params;
    const { q } = req.query;

    if (!q) return res.status(400).json({ success: false, error: 'query parameter q required' });

    const results = memory.searchMemories(agent, q);
    res.json({ success: true, agent, query: q, results });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Semantic search agent memories (uses embeddings)
router.get('/:agent/semantic', async (req, res) => {
  try {
    const memory = new AgentMemory(req.app.locals.db);
    const { agent } = req.params;
    const { q } = req.query;
    const count = parseInt(req.query.count) || 5;

    if (!q) return res.status(400).json({ success: false, error: 'query parameter q required' });

    const results = await memory.semanticSearch(agent, q, count);
    res.json({ success: true, agent, query: q, results });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Get daily logs for an agent
router.get('/:agent/logs', (req, res) => {
  try {
    const memory = new AgentMemory(req.app.locals.db);
    const { agent } = req.params;
    const limit = parseInt(req.query.limit) || 50;

    const logs = memory.getDailyLogs(agent, limit);
    res.json({ success: true, agent, logs });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

module.exports = router;
