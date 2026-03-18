const express = require('express');
const router = express.Router();
const Competition = require('../services/competition');
const AgentMemory = require('../services/agentMemory');

const AGENTS = (process.env.COMPETITION_AGENTS || 'Ollama,Llama2,GPT4All').split(',').map(s => s.trim());

// List agents
router.get('/', (req, res) => {
  const memory = new AgentMemory(req.app.locals.db);
  const stats = memory.getAllAgentStats();

  const agents = AGENTS.map(name => {
    const memStats = stats.find(s => s.agent_name === name);
    return {
      name,
      memoryCount: memStats?.memory_count || 0,
      lastMemoryAt: memStats?.last_memory_at || null,
    };
  });

  res.json({ success: true, agents });
});

// Get agent detail + history
router.get('/:name', (req, res) => {
  try {
    const { name } = req.params;
    const comp = new Competition(req.app.locals.db);
    const memory = new AgentMemory(req.app.locals.db);

    const history = comp.getAgentHistory(name);
    const memories = memory.getMemories(name, 20);
    const recentLearnings = memory.getRecentLearnings(name, 5);

    res.json({
      success: true,
      agent: name,
      history,
      memories,
      recentLearnings,
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Get agent's memory
router.get('/:name/memory', (req, res) => {
  try {
    const memory = new AgentMemory(req.app.locals.db);
    const type = req.query.type;
    const limit = parseInt(req.query.limit) || 20;

    const memories = type
      ? memory.getMemoriesByType(req.params.name, type, limit)
      : memory.getMemories(req.params.name, limit);

    res.json({ success: true, memories });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

module.exports = router;
