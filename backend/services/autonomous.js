const Competition = require('./competition');
const ollama = require('./ollama');
const logger = require('./logger');

const TASK_POOL = [
  // --- Reasoning & Analysis ---
  "Explain the concept of recursion to a 10-year-old using a real-world analogy.",
  "What are the pros and cons of remote work for both employers and employees?",
  "Compare and contrast two different approaches to solving climate change.",
  "Explain the psychology behind why people procrastinate and how to overcome it.",
  "What lessons can modern businesses learn from the rise and fall of Blockbuster?",
  "Analyze the ethical implications of autonomous vehicles making life-or-death decisions.",
  "What are the strongest arguments for and against universal basic income?",
  // --- Creative & Writing ---
  "Write a compelling product description for a smart water bottle that tracks hydration.",
  "Write a persuasive argument for why learning to code should be mandatory in schools.",
  "Create a short story (under 300 words) about an AI that discovers it has emotions.",
  "Write a motivational speech for graduates entering the job market during a recession.",
  "Craft a detailed metaphor that explains blockchain technology to a complete beginner.",
  // --- Strategy & Planning ---
  "Describe three innovative ways cities could reduce traffic congestion.",
  "Design a 30-day self-improvement challenge. List each day's task.",
  "Create a step-by-step guide for someone starting a side business with zero budget.",
  "Design a curriculum for teaching critical thinking to high school students.",
  "Propose a realistic plan to reduce food waste by 50% in a mid-size city.",
  // --- Technical & Knowledge ---
  "Explain quantum computing in simple terms. Why should non-technical people care?",
  "Describe how AI will change the music industry in the next 5 years.",
  "What are the most important skills for the next decade and why?",
  "Explain how CRISPR gene editing works and its potential impact on medicine.",
  "What would the internet look like if it were redesigned from scratch today?",
  // --- Deep Thinking ---
  "What would an ideal education system look like if redesigned from scratch?",
  "What are three underrated habits that successful people share?",
  "If you could send one message to every human on Earth, what would it be and why?",
  "What is the most important unsolved problem in science and why does it matter?",
  "How should society balance individual privacy with collective security?",
  "What would a post-scarcity economy look like and how would human purpose change?",
  // --- Multi-step Complex ---
  "Research the history of the printing press, then explain how social media is the modern equivalent, and predict the next evolution.",
  "Analyze three different economic systems (capitalism, socialism, mixed), evaluate their strengths, then propose an ideal hybrid.",
  "Explain photosynthesis, then draw parallels to solar energy technology, then predict breakthroughs in the next decade.",
];

let loopRunning = false;
let loopTimer = null;
let humanBusy = false;

function setHumanBusy(val) { humanBusy = !!val; }
function getHumanBusy() { return humanBusy; }

function startAutonomousLoop(db, intervalMs) {
  if (loopRunning) return;
  loopRunning = true;

  async function runRound() {
    if (!loopRunning) return;

    try {
      if (humanBusy) {
        logger.info('autonomous', 'skipped_human_busy');
        if (loopRunning) loopTimer = setTimeout(runRound, intervalMs);
        return;
      }

      // Check if any Ollama server is currently handling requests
      const poolStatus = ollama.getPoolStatus();
      const activeReqs = poolStatus.reduce((sum, s) => sum + s.activeRequests, 0);
      if (activeReqs > 0) {
        logger.info('autonomous', 'skipped_pool_busy', { activeRequests: activeReqs });
        if (loopRunning) loopTimer = setTimeout(runRound, intervalMs);
        return;
      }

      const healthy = await ollama.isHealthy();
      if (!healthy) {
        logger.warn('autonomous', 'ollama_not_healthy');
        if (loopRunning) loopTimer = setTimeout(runRound, intervalMs);
        return;
      }

      const comp = new Competition(db);
      const prompt = TASK_POOL[Math.floor(Math.random() * TASK_POOL.length)];

      logger.round('autonomous_start', { prompt: prompt.slice(0, 60) });

      const round = comp.createRound(prompt, null, 'autonomous');
      const responses = await comp.collectResponses(round.id);

      // Auto-score based on response quality metrics
      const scored = await autoScore(responses, db, round.id);

      logger.round('autonomous_judged', { roundId: round.id, winner: scored.winner });

      // Cooldown: wait 15s for Ollama to clear, then check if human jumped in
      await new Promise(r => setTimeout(r, 15000));
      if (humanBusy) {
        logger.info('autonomous', 'reflect_deferred_human_busy', { roundId: round.id });
      } else {
        // Auto-reflect
        try {
          await comp.collectReflections(round.id);
          logger.round('autonomous_reflected', { roundId: round.id });
        } catch (err) {
          logger.warn('autonomous', `reflection_skipped: ${err.message}`, { roundId: round.id });
        }
      }

    } catch (err) {
      logger.error('autonomous', 'round_failed', { error: err.message });
    }

    if (loopRunning) {
      loopTimer = setTimeout(runRound, intervalMs);
    }
  }

  loopTimer = setTimeout(runRound, intervalMs);
  logger.system('autonomous_loop_started', { intervalSec: intervalMs / 1000 });
}

function stopAutonomousLoop() {
  loopRunning = false;
  if (loopTimer) clearTimeout(loopTimer);
  logger.system('autonomous_loop_stopped');
}

function isRunning() {
  return loopRunning;
}

// Structured JSON schema for LLM judge output
const JUDGE_FORMAT = {
  type: 'object',
  properties: {
    winner: { type: 'string', description: 'Name of the winning agent' },
    runner_up: { type: 'string', description: 'Name of the runner-up agent' },
    last_place: { type: 'string', description: 'Name of the last-place agent' },
    scores: {
      type: 'object',
      description: 'Numeric score (1-10) for each agent',
      additionalProperties: { type: 'number' },
    },
    explanation: { type: 'string', description: 'Brief explanation of the ranking' },
  },
  required: ['winner', 'runner_up', 'last_place', 'scores', 'explanation'],
};

async function autoScore(responses, db, roundId) {
  const successfulResponses = responses.filter(r => r.success);
  if (successfulResponses.length < 2) {
    return { winner: successfulResponses[0]?.agent || 'none' };
  }

  // Load full response texts from DB
  const agentTexts = successfulResponses.map(r => {
    const resp = db.prepare(`SELECT * FROM responses WHERE round_id = ? AND agent_name = ?`).get(roundId, r.agent);
    return { agent: r.agent, text: resp?.response_text || '(no response)' };
  });

  const round = db.prepare(`SELECT prompt FROM rounds WHERE id = ?`).get(roundId);
  const prompt = round?.prompt || '(unknown prompt)';

  // Build judge prompt with specific evaluation criteria
  const responseSections = agentTexts
    .map(a => `=== ${a.agent} ===\n${a.text.slice(0, 1200)}`)
    .join('\n\n');

  const judgePrompt = `You are an expert judge evaluating AI agent responses.

PROMPT: ${prompt.slice(0, 400)}

RESPONSES:
${responseSections}

Evaluate each agent on these 5 criteria (1-10 each):
1. ACCURACY: Are facts correct? No hallucinations?
2. DEPTH: Thorough coverage? Specific examples/evidence?
3. STRUCTURE: Clear organization? Headings, bullets, flow?
4. RELEVANCE: Directly addresses the prompt? No filler?
5. INSIGHT: Original thinking? Goes beyond the obvious?

The agent names are: ${agentTexts.map(a => a.agent).join(', ')}.
Determine winner, runner_up, and last_place. Include per-agent scores.`;

  try {
    const judgeMessages = [
      { role: 'system', content: 'You are a fair, analytical judge. Evaluate responses and return a structured judgment.' },
      { role: 'user', content: judgePrompt },
    ];

    const result = await ollama.chatCompletion(judgeMessages, {
      model: 'tinyllama:latest',
      maxTokens: 256,
      timeout: 60000,
      agent: 'Judge',
      agentIndex: 0,
      format: JUDGE_FORMAT,
    });

    const judgment = JSON.parse(result.text);

    // Validate agent names are real
    const agentNames = agentTexts.map(a => a.agent);
    if (!agentNames.includes(judgment.winner) || !agentNames.includes(judgment.runner_up)) {
      throw new Error(`Invalid agent names in judgment: ${JSON.stringify(judgment)}`);
    }
    // Fill last_place if missing or invalid
    if (!agentNames.includes(judgment.last_place)) {
      judgment.last_place = agentNames.find(a => a !== judgment.winner && a !== judgment.runner_up) || agentNames[agentNames.length - 1];
    }

    const explanation = `LLM Judge: ${judgment.explanation || 'No explanation'}. Scores: ${JSON.stringify(judgment.scores || {})}`;

    const comp = new Competition(db);
    comp.submitJudgment(roundId, judgment.winner, judgment.runner_up, judgment.last_place, explanation);

    logger.info('autonomous', 'llm_judge_complete', { roundId, winner: judgment.winner, scores: judgment.scores });

    // Update Elo ratings
    try {
      updateElo(db, judgment.winner, judgment.runner_up, judgment.last_place);
    } catch (err) {
      logger.warn('autonomous', 'elo_update_failed', { error: err.message });
    }

    return { winner: judgment.winner, runnerUp: judgment.runner_up, lastPlace: judgment.last_place, scores: judgment.scores };
  } catch (err) {
    // Fallback: heuristic scoring if LLM judge fails
    logger.warn('autonomous', 'llm_judge_failed_fallback_heuristic', { roundId, error: err.message });

    const agentScores = agentTexts
      .map(a => {
        const lengthScore = Math.min(a.text.length / 500, 3);
        const structureScore = (a.text.match(/\n/g) || []).length > 3 ? 1.5 : 0.5;
        const listScore = (a.text.match(/^\s*[-•*\d]/gm) || []).length > 0 ? 1 : 0;
        return { agent: a.agent, score: lengthScore + structureScore + listScore };
      })
      .sort((a, b) => b.score - a.score);

    if (agentScores.length < 3) return { winner: agentScores[0]?.agent || 'none' };

    const comp = new Competition(db);
    comp.submitJudgment(roundId, agentScores[0].agent, agentScores[1].agent, agentScores[2].agent, 'Heuristic fallback: length + structure + formatting');

    return { winner: agentScores[0].agent, runnerUp: agentScores[1].agent, lastPlace: agentScores[2].agent, scores: agentScores };
  }
}

// --- Elo Rating System ---
function ensureEloTable(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS elo_ratings (
      agent_name TEXT PRIMARY KEY,
      rating REAL DEFAULT 1200,
      peak_rating REAL DEFAULT 1200,
      matches INTEGER DEFAULT 0,
      updated_at DATETIME DEFAULT (datetime('now'))
    )
  `);
}

function getElo(db, agent) {
  const row = db.prepare(`SELECT rating FROM elo_ratings WHERE agent_name = ?`).get(agent);
  if (row) return row.rating;
  db.prepare(`INSERT OR IGNORE INTO elo_ratings (agent_name) VALUES (?)`).run(agent);
  return 1200;
}

function updateElo(db, winner, runnerUp, lastPlace) {
  ensureEloTable(db);
  const K = 32;
  const rW = getElo(db, winner);
  const rR = getElo(db, runnerUp);
  const rL = getElo(db, lastPlace);

  // Expected scores (pairwise)
  const eWR = 1 / (1 + Math.pow(10, (rR - rW) / 400));
  const eWL = 1 / (1 + Math.pow(10, (rL - rW) / 400));
  const eRW = 1 - eWR;
  const eRL = 1 / (1 + Math.pow(10, (rL - rR) / 400));
  const eLW = 1 - eWL;
  const eLR = 1 - eRL;

  // Actual scores: winner beats both (1), runner-up beats last (1) loses to winner (0), last loses both (0)
  const newW = rW + K * ((1 - eWR) + (1 - eWL)) / 2;
  const newR = rR + K * ((0 - eRW) + (1 - eRL)) / 2;
  const newL = rL + K * ((0 - eLW) + (0 - eLR)) / 2;

  const upsert = db.prepare(`
    INSERT INTO elo_ratings (agent_name, rating, peak_rating, matches, updated_at)
    VALUES (?, ?, ?, 1, datetime('now'))
    ON CONFLICT(agent_name) DO UPDATE SET
      rating = ?, peak_rating = MAX(peak_rating, ?), matches = matches + 1, updated_at = datetime('now')
  `);
  upsert.run(winner, newW, newW, newW, newW);
  upsert.run(runnerUp, newR, Math.max(newR, rR), newR, newR);
  upsert.run(lastPlace, newL, Math.max(newL, rL), newL, newL);

  logger.info('autonomous', 'elo_updated', {
    winner: { agent: winner, rating: Math.round(newW) },
    runnerUp: { agent: runnerUp, rating: Math.round(newR) },
    lastPlace: { agent: lastPlace, rating: Math.round(newL) },
  });
}

module.exports = { startAutonomousLoop, stopAutonomousLoop, isRunning, setHumanBusy, getHumanBusy, ensureEloTable };
