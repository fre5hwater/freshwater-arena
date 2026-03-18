const { v4: uuidv4 } = require('uuid');
const fs = require('fs');
const ollama = require('./ollama');
const search = require('./search');
const AgentMemory = require('./agentMemory');
const logger = require('./logger');

// Read uploaded file content for prompt injection
function readFileContent(filePath, maxChars = 4000) {
  if (!filePath) return null;
  try {
    const content = fs.readFileSync(filePath, 'utf-8');
    if (content.length > maxChars) {
      return content.slice(0, maxChars) + `\n... [truncated, ${content.length} chars total]`;
    }
    return content;
  } catch {
    return null;
  }
}

const Governance = require('./governance');

const AGENTS = (process.env.COMPETITION_AGENTS || 'Ollama,Llama2,GPT4All').split(',').map(s => s.trim());

class Competition {
  constructor(db) {
    this.db = db;
    this.memory = new AgentMemory(db);
    this.governance = new Governance(db);
    this._ensureAgentConfigs();
  }

  _ensureAgentConfigs() {
    const ins = this.db.prepare(`INSERT OR IGNORE INTO agent_config (agent_name, model) VALUES (?, ?)`);
    for (const a of AGENTS) {
      ins.run(a, ollama.DEFAULT_MODEL);
    }
  }

  getAgentConfig(agentName) {
    return this.db.prepare(`SELECT * FROM agent_config WHERE agent_name = ?`).get(agentName) || {
      agent_name: agentName, model: ollama.DEFAULT_MODEL, temperature: 0.7, max_tokens: 2048,
    };
  }

  recordTokenStats(sessionType, agentName, roundId, result) {
    this.db.prepare(`
      INSERT INTO token_stats (session_type, agent_name, round_id, model, prompt_tokens, completion_tokens, total_tokens, duration_ms, attempt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      sessionType, agentName, roundId,
      result.model || ollama.DEFAULT_MODEL,
      result.promptEvalCount || 0,
      result.evalCount || 0,
      (result.promptEvalCount || 0) + (result.evalCount || 0),
      result.durationMs || 0,
      result.attempt || 1
    );
  }

  // --- Round Lifecycle ---

  createRound(prompt, filePath = null, mode = 'human') {
    const id = uuidv4().slice(0, 8);
    this.db.prepare(`
      INSERT INTO rounds (id, prompt, file_path, status, mode) VALUES (?, ?, ?, 'created', ?)
    `).run(id, prompt, filePath, mode);

    this.memory.logEvent('round_created', null, id, { prompt, mode });
    return { id, prompt, status: 'created', mode, agents: AGENTS };
  }

  getRound(id) {
    const round = this.db.prepare(`SELECT * FROM rounds WHERE id = ?`).get(id);
    if (!round) return null;

    const responses = this.db.prepare(`SELECT * FROM responses WHERE round_id = ?`).all(id);
    const judgment = this.db.prepare(`SELECT * FROM judgments WHERE round_id = ?`).get(id);
    const reflections = this.db.prepare(`SELECT * FROM reflections WHERE round_id = ?`).all(id);
    const scores = this.db.prepare(`SELECT * FROM scores WHERE round_id = ?`).all(id);

    return { ...round, responses, judgment, reflections, scores };
  }

  listRounds(limit = 50) {
    return this.db.prepare(`
      SELECT r.*, 
        (SELECT COUNT(*) FROM responses WHERE round_id = r.id) as response_count,
        (SELECT winner FROM judgments WHERE round_id = r.id) as winner
      FROM rounds r ORDER BY r.created_at DESC LIMIT ?
    `).all(limit);
  }

  // --- Collect Responses (parallel, per-agent model routing) ---

  async collectResponses(roundId) {
    const round = this.db.prepare(`SELECT * FROM rounds WHERE id = ?`).get(roundId);
    if (!round) throw new Error('Round not found');
    if (round.status !== 'created') throw new Error(`Round is ${round.status}, expected 'created'`);

    this.db.prepare(`UPDATE rounds SET status = 'collecting' WHERE id = ?`).run(roundId);
    logger.round('collect_start', { roundId, agents: AGENTS });

    // Pre-flight: web research (zero-token if SearXNG is down)
    let searchContext = '';
    try {
      const query = search.buildSearchQuery(round.prompt);
      const results = await search.search(query, { agent: 'shared' });
      searchContext = await search.formatSearchContext(results);
    } catch (err) {
      logger.warn('round', 'search_skipped', { roundId, error: err.message });
    }

    const generateForAgent = async (agent, agentIndex) => {
      const startTime = Date.now();
      const config = this.getAgentConfig(agent);

      // Governance check — skip disabled or over-budget agents
      const check = this.governance.checkAgent(agent);
      if (!check.allowed) {
        logger.info('round', 'agent_skipped_governance', { agent, roundId, reason: check.reason });
        this.db.prepare(`
          INSERT INTO responses (round_id, agent_name, error, duration_ms) VALUES (?, ?, ?, 0)
        `).run(roundId, agent, `Skipped: ${check.reason}`);
        return { agent, success: false, error: check.reason };
      }

      try {
        const learnings = this.memory.getRecentLearningsSync(agent, 5);
        const winnerInsights = this.memory.getWinnerInsights(agent, 2);
        let systemPrompt = config.system_prompt || `You are ${agent}, an AI competing in a multi-agent arena.\nRules: Never repeat the prompt. Start with a **bold title**. Use **bold labels** and - bullet points for lists. Keep paragraphs short. Be thorough. End with a key takeaway.`;
        if (learnings.length > 0) {
          systemPrompt += `\n\nYour lessons from previous rounds:\n${learnings.map((l, i) => `${i + 1}. ${l}`).join('\n')}`;
        }
        if (winnerInsights.length > 0) {
          systemPrompt += `\n\nWhat winning agents did differently:\n${winnerInsights.map((w, i) => `${i + 1}. ${w}`).join('\n')}`;
        }
        if (searchContext) {
          systemPrompt += searchContext;
        }

        // Inject file content if uploaded
        let agentPrompt = round.prompt;
        const fileContent = readFileContent(round.file_path);
        if (fileContent) {
          const fileName = round.file_path.split(/[\\/]/).pop();
          agentPrompt += `\n\nAttached file (${fileName}):\n\`\`\`\n${fileContent}\n\`\`\``;
        }

        const chatMessages = [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: agentPrompt },
        ];

        const result = await ollama.chatCompletion(chatMessages, {
          model: config.model,
          maxTokens: config.max_tokens || 512,
          temperature: config.temperature || 0.7,
          timeout: 120000,
          agent,
          agentIndex,
        });

        const durationMs = Date.now() - startTime;

        this.db.prepare(`
          INSERT INTO responses (round_id, agent_name, response_text, model_used, duration_ms)
          VALUES (?, ?, ?, ?, ?)
        `).run(roundId, agent, result.text, result.model, durationMs);

        this.recordTokenStats('round', agent, roundId, result);
        this.memory.logEvent('response', agent, roundId, {
          length: result.text.length, durationMs,
          tokens: (result.promptEvalCount || 0) + (result.evalCount || 0),
          model: result.model, attempt: result.attempt,
        });
        this.memory.addToSession(agent, `Round ${roundId}: Responded in ${durationMs}ms (${result.evalCount} tokens)`);

        return { agent, success: true, length: result.text.length, durationMs, tokens: (result.promptEvalCount || 0) + (result.evalCount || 0) };
      } catch (err) {
        const durationMs = Date.now() - startTime;
        this.db.prepare(`
          INSERT INTO responses (round_id, agent_name, error, duration_ms)
          VALUES (?, ?, ?, ?)
        `).run(roundId, agent, err.message, durationMs);

        logger.error('round', 'agent_response_failed', { agent, roundId, error: err.message });
        return { agent, success: false, error: err.message };
      }
    };

    // Sequential execution — avoids CPU contention on resource-constrained servers
    const results = [];
    for (let i = 0; i < AGENTS.length; i++) {
      try {
        const result = await generateForAgent(AGENTS[i], i);
        results.push(result);
      } catch (err) {
        results.push({ agent: AGENTS[i], success: false, error: err.message });
      }
    }

    logger.round('collect_complete', { roundId, results: results.map(r => ({ agent: r.agent, success: r.success })) });
    this.db.prepare(`UPDATE rounds SET status = 'awaiting_judgment' WHERE id = ?`).run(roundId);
    return results;
  }

  // --- Submit Judgment ---

  submitJudgment(roundId, winner, runnerUp, lastPlace, explanation) {
    const round = this.db.prepare(`SELECT * FROM rounds WHERE id = ?`).get(roundId);
    if (!round) throw new Error('Round not found');

    // Allow re-judging
    this.db.prepare(`DELETE FROM judgments WHERE round_id = ?`).run(roundId);
    this.db.prepare(`DELETE FROM scores WHERE round_id = ?`).run(roundId);

    this.db.prepare(`
      INSERT INTO judgments (round_id, winner, runner_up, last_place, explanation)
      VALUES (?, ?, ?, ?, ?)
    `).run(roundId, winner, runnerUp, lastPlace, explanation);

    // Assign points: winner=3, runner_up=2, last=1
    const scoring = [
      { agent: winner, points: 3, rank: 1 },
      { agent: runnerUp, points: 2, rank: 2 },
      { agent: lastPlace, points: 1, rank: 3 },
    ];

    const insertScore = this.db.prepare(`
      INSERT INTO scores (round_id, agent_name, points, rank, breakdown)
      VALUES (?, ?, ?, ?, ?)
    `);

    for (const s of scoring) {
      insertScore.run(roundId, s.agent, s.points, s.rank, JSON.stringify({ judgment: 'human', explanation }));
    }

    this.db.prepare(`UPDATE rounds SET status = 'judged', judged_at = datetime('now') WHERE id = ?`).run(roundId);

    this.memory.logEvent('judgment', null, roundId, { winner, runnerUp, lastPlace, explanation });

    return { roundId, winner, runnerUp, lastPlace, scores: scoring };
  }

  // --- Agent Self-Reflection (parallel, per-agent model routing) ---

  async collectReflections(roundId) {
    const round = this.getRound(roundId);
    if (!round) throw new Error('Round not found');
    if (!round.judgment) throw new Error('Round has not been judged yet');

    logger.round('reflect_start', { roundId, agents: AGENTS });

    const reflectForAgent = async (agent, agentIndex) => {
      try {
        const config = this.getAgentConfig(agent);
        const agentResponse = round.responses.find(r => r.agent_name === agent);
        const otherResponses = round.responses.filter(r => r.agent_name !== agent && r.response_text);

        const ownText = (agentResponse?.response_text || '(failed)').slice(0, 400);
        const othersText = otherResponses.map(r => `${r.agent_name}: ${(r.response_text || '').slice(0, 300)}`).join('\n');
        const rank = round.judgment.winner === agent ? '1st (WINNER)' : round.judgment.runner_up === agent ? '2nd (Runner-up)' : '3rd (Last place)';

        const reflectionPrompt = `You are ${agent}. Arena competition result:
PROMPT: ${round.prompt.slice(0, 200)}
YOUR RESPONSE (excerpt): ${ownText}
OTHERS (excerpts):
${othersText}
RESULT: Winner=${round.judgment.winner}, Runner-up=${round.judgment.runner_up}, Last=${round.judgment.last_place}. You=${rank}.
Judge said: ${(round.judgment.explanation || 'none').slice(0, 200)}

Give:
1. REFLECTION: Why you ranked here (2-3 sentences)
2. IMPROVEMENTS: Specific changes for next time (2-3 bullet points)
3. QUESTIONS: One question for the judge`;

        const reflectMessages = [
          { role: 'system', content: `You are ${agent}. Reflect honestly on your arena performance.` },
          { role: 'user', content: reflectionPrompt },
        ];

        const result = await ollama.chatCompletion(reflectMessages, {
          model: config.model,
          maxTokens: 256,
          timeout: 60000,
          agent,
          agentIndex,
        });

        const text = result.text;
        const improvements = extractSection(text, 'IMPROVEMENTS', 'QUESTIONS') || '';
        const questions = extractSection(text, 'QUESTIONS') || '';

        this.db.prepare(`
          INSERT INTO reflections (round_id, agent_name, reflection_text, improvements, questions)
          VALUES (?, ?, ?, ?, ?)
        `).run(roundId, agent, text, improvements, questions);

        this.recordTokenStats('reflection', agent, roundId, result);

        // Save rich contextual memory (fire-and-forget with embedding)
        const memoryContent = `Topic: ${round.prompt.slice(0, 100)}. Ranked ${rank}. ${improvements.slice(0, 300)}`;
        this.memory.saveMemory(agent, roundId, memoryContent, 'learned').catch(() => {});

        // Save winning strategies to shared knowledge
        if (rank === '1st (WINNER)' && improvements.length > 10) {
          try {
            this.memory.saveSharedKnowledge(
              round.prompt.slice(0, 100),
              `Winner ${agent}: ${improvements.slice(0, 400)}`,
              'arena_winner'
            );
          } catch { /* non-critical */ }
        }

        this.memory.logEvent('reflection', agent, roundId, {
          rank, hasQuestions: questions.length > 0,
          tokens: (result.promptEvalCount || 0) + (result.evalCount || 0),
        });

        return { agent, success: true };
      } catch (err) {
        logger.error('round', 'reflection_failed', { agent, roundId, error: err.message });
        return { agent, success: false, error: err.message };
      }
    };

    // Sequential execution — single Ollama server, avoid CPU contention
    const results = [];
    for (let i = 0; i < AGENTS.length; i++) {
      try {
        const result = await reflectForAgent(AGENTS[i], i);
        results.push(result);
      } catch (err) {
        results.push({ agent: AGENTS[i], success: false, error: err.message });
      }
    }

    logger.round('reflect_complete', { roundId });
    this.db.prepare(`UPDATE rounds SET status = 'reflected', closed_at = datetime('now') WHERE id = ?`).run(roundId);
    return results;
  }

  // --- Leaderboard ---

  getLeaderboard() {
    return this.db.prepare(`
      SELECT agent_name,
        SUM(points) as total_points,
        COUNT(*) as rounds_played,
        SUM(CASE WHEN rank = 1 THEN 1 ELSE 0 END) as wins,
        SUM(CASE WHEN rank = 2 THEN 1 ELSE 0 END) as runner_ups,
        SUM(CASE WHEN rank = 3 THEN 1 ELSE 0 END) as losses,
        ROUND(AVG(points), 2) as avg_points
      FROM scores
      GROUP BY agent_name
      ORDER BY total_points DESC
    `).all();
  }

  getAgentHistory(agentName) {
    return this.db.prepare(`
      SELECT s.*, r.prompt, j.explanation
      FROM scores s
      JOIN rounds r ON s.round_id = r.id
      LEFT JOIN judgments j ON s.round_id = j.round_id
      WHERE s.agent_name = ?
      ORDER BY s.created_at DESC
    `).all(agentName);
  }

  getStatistics() {
    const totalRounds = this.db.prepare(`SELECT COUNT(*) as c FROM rounds`).get().c;
    const completedRounds = this.db.prepare(`SELECT COUNT(*) as c FROM rounds WHERE status IN ('judged','reflected')`).get().c;
    const leaderboard = this.getLeaderboard();
    const recentRounds = this.listRounds(5);

    return { totalRounds, completedRounds, leaderboard, recentRounds, agents: AGENTS };
  }
}

function extractSection(text, startMarker, endMarker = null) {
  // Find the start marker (handles "1. IMPROVEMENTS:", "IMPROVEMENTS:", "**IMPROVEMENTS**:", etc.)
  const startRe = new RegExp(`(?:^|\\n)\\s*(?:\\d+\\.\\s*)?(?:\\*\\*)?${startMarker}(?:\\*\\*)?\\s*[:.]?\\s*`, 'i');
  const startMatch = text.match(startRe);
  if (!startMatch) return '';

  const after = text.slice(startMatch.index + startMatch[0].length);

  if (endMarker) {
    const endRe = new RegExp(`(?:^|\\n)\\s*(?:\\d+\\.\\s*)?(?:\\*\\*)?${endMarker}(?:\\*\\*)?\\s*[:.]?`, 'i');
    const endMatch = after.match(endRe);
    if (endMatch) return after.slice(0, endMatch.index).trim();
  }

  return after.trim();
}

module.exports = Competition;
