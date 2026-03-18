const ollama = require('./ollama');
const search = require('./search');
const logger = require('./logger');

/**
 * Subagent Spawning System
 * Decomposes complex tasks into subtasks, dispatches parallel workers, aggregates results.
 *
 * Flow: task → planner LLM → subtasks[] → sequential workers → aggregator LLM → final result
 */

const MAX_SUBTASKS = 5;
const WORKER_TIMEOUT = 90000;
const WORKER_MAX_TOKENS = 512;

class SubagentOrchestrator {
  constructor(db) {
    this.db = db;
    this._ensureTable();
  }

  _ensureTable() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS subtask_runs (
        id TEXT PRIMARY KEY,
        parent_task TEXT NOT NULL,
        prompt TEXT NOT NULL,
        status TEXT DEFAULT 'pending',
        subtasks TEXT,
        results TEXT,
        final_result TEXT,
        model TEXT,
        total_tokens INTEGER DEFAULT 0,
        total_duration_ms INTEGER DEFAULT 0,
        created_at DATETIME DEFAULT (datetime('now')),
        completed_at DATETIME
      )
    `);
  }

  // --- Step 1: Planner — decompose task into subtasks ---
  async planSubtasks(task) {
    const plannerPrompt = `You are a strategic task planner. Decompose the following complex task into 2-${MAX_SUBTASKS} focused subtasks.

Decomposition strategy:
- Each subtask should be INDEPENDENT (can be solved alone)
- Each subtask should cover a DISTINCT aspect (no overlap)
- Order subtasks from foundational research to synthesis
- Make subtasks specific and actionable (not vague)

TASK: ${task}

Respond with ONLY a JSON array of subtask strings:
[`;

    const planMessages = [
      { role: 'system', content: 'You are a task decomposition expert. Reply with ONLY a valid JSON array of strings. No other text.' },
      { role: 'user', content: plannerPrompt },
    ];

    const result = await ollama.chatCompletion(planMessages, {
      model: ollama.DEFAULT_MODEL,
      maxTokens: 256,
      timeout: 30000,
      agent: 'Planner',
      agentIndex: 0,
    });

    let subtasks = [];

    // Try parsing with prepended bracket (we cut the prompt at "[")
    try {
      const raw = '[' + result.text.trim();
      const match = raw.match(/\[[\s\S]*?\]/);
      if (match) subtasks = JSON.parse(match[0]);
    } catch { /* fall through */ }

    // Try parsing the raw LLM output directly
    if (subtasks.length === 0) {
      try {
        const directMatch = result.text.match(/\[[\s\S]*?\]/);
        if (directMatch) subtasks = JSON.parse(directMatch[0]);
      } catch { /* fall through */ }
    }

    // Fallback: split by numbered lines
    if (subtasks.length === 0) {
      subtasks = result.text
        .split('\n')
        .map(l => l.replace(/^\s*[-•*\d.)\]"]+\s*/, '').replace(/[",\]]+$/, '').trim())
        .filter(l => l.length > 10)
        .slice(0, MAX_SUBTASKS);
    }

    // Ultimate fallback: run as single task
    if (subtasks.length === 0) subtasks = [task];

    // Filter out non-string or empty entries
    subtasks = subtasks.filter(s => typeof s === 'string' && s.trim().length > 5);
    return subtasks.slice(0, MAX_SUBTASKS);
  }

  // --- Step 2: Worker — execute one subtask with optional search + memory ---
  async executeSubtask(subtask, index, options = {}) {
    const { useSearch = true, memory = null } = options;
    let searchContext = '';
    if (useSearch) {
      try {
        const query = search.buildSearchQuery(subtask);
        const results = await search.search(query, { agent: `Worker-${index}`, maxResults: 3 });
        searchContext = search.formatSearchContext(results);
      } catch { /* skip */ }
    }

    // Pull relevant knowledge if memory system is available
    let knowledgeContext = '';
    if (memory) {
      try {
        const shared = memory.getSharedKnowledge(subtask, 3);
        if (shared.length > 0) {
          knowledgeContext = `\n\nRelevant prior knowledge:\n${shared.map((k, i) => `${i + 1}. ${k}`).join('\n')}`;
        }
      } catch { /* skip */ }
    }

    const systemPrompt = `You are Worker-${index}, a specialist AI agent. Your job is to thoroughly complete ONE specific subtask.

Instructions:
- Be detailed and precise
- Use evidence, examples, or data when possible
- Structure your response clearly with headings and bullets
- Cover the subtask completely — don't leave gaps${searchContext}${knowledgeContext}`;

    const workerMessages = [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: subtask },
    ];

    const result = await ollama.chatCompletion(workerMessages, {
      model: ollama.DEFAULT_MODEL,
      maxTokens: WORKER_MAX_TOKENS,
      timeout: WORKER_TIMEOUT,
      agent: `Worker-${index}`,
      agentIndex: 0,
    });

    return {
      subtask,
      index,
      text: result.text,
      tokens: (result.promptEvalCount || 0) + (result.evalCount || 0),
      durationMs: result.durationMs,
      model: result.model,
    };
  }

  // --- Step 3: Aggregator — merge subtask results into final output ---
  async aggregateResults(originalTask, subtaskResults) {
    const validResults = subtaskResults.filter(r => r.text && r.text !== '(failed)' && r.text.length > 1);

    // Give aggregator the FULL worker output (up to 800 chars each) — not 300
    const sections = validResults
      .map((r, i) => `=== Subtask ${i + 1}: ${r.subtask} ===\n${r.text.slice(0, 800)}`)
      .join('\n\n');

    const aggregatorPrompt = `You are synthesizing research from ${validResults.length} specialist workers into one comprehensive answer.

ORIGINAL TASK: ${originalTask}

WORKER RESULTS:
${sections}

Synthesize these into a single well-structured response that:
- Opens with a clear summary
- Integrates all worker findings (don't just list them)
- Resolves any contradictions between workers
- Ends with a concrete conclusion or key takeaway
- Uses **bold headings** and bullet points for readability`;

    const aggMessages = [
      { role: 'system', content: 'You are an expert synthesizer. Merge multiple research notes into one polished, comprehensive answer.' },
      { role: 'user', content: aggregatorPrompt },
    ];

    const result = await ollama.chatCompletion(aggMessages, {
      model: ollama.DEFAULT_MODEL,
      maxTokens: WORKER_MAX_TOKENS,
      timeout: WORKER_TIMEOUT,
      agent: 'Aggregator',
      agentIndex: 0,
    });

    return {
      text: result.text,
      tokens: (result.promptEvalCount || 0) + (result.evalCount || 0),
      durationMs: result.durationMs,
    };
  }

  // --- Full orchestration: plan → execute → aggregate ---
  async run(task, options = {}) {
    const { useSearch = true, memory = null } = options;
    const runId = `sub_${Date.now().toString(36)}`;
    const startTime = Date.now();

    logger.info('subagent', 'run_start', { runId, task: task.slice(0, 100) });

    // Save to DB
    this.db.prepare(`
      INSERT INTO subtask_runs (id, parent_task, prompt, status) VALUES (?, ?, ?, 'planning')
    `).run(runId, task, task);

    try {
      // Step 1: Plan
      logger.info('subagent', 'planning', { runId });
      const subtasks = await this.planSubtasks(task);
      this.db.prepare(`UPDATE subtask_runs SET subtasks = ?, status = 'executing' WHERE id = ?`)
        .run(JSON.stringify(subtasks), runId);

      logger.info('subagent', 'plan_complete', { runId, subtaskCount: subtasks.length, subtasks });

      // Step 2: Execute subtasks SEQUENTIALLY (single Ollama server, avoid CPU contention)
      const results = [];
      for (let i = 0; i < subtasks.length; i++) {
        logger.info('subagent', 'worker_start', { runId, worker: i + 1, total: subtasks.length, subtask: subtasks[i].slice(0, 80) });

        try {
          const result = await this.executeSubtask(subtasks[i], i, { useSearch, memory });
          results.push(result);
          logger.info('subagent', 'worker_done', { runId, worker: i + 1, tokens: result.tokens, durationMs: result.durationMs });
        } catch (err) {
          logger.warn('subagent', 'worker_failed', { runId, index: i, error: err.message });
          results.push({ subtask: subtasks[i], index: i, text: '(failed)', tokens: 0, durationMs: 0 });
        }
      }

      const workerTokens = results.reduce((sum, r) => sum + (r.tokens || 0), 0);
      const succeeded = results.filter(r => r.text !== '(failed)').length;
      logger.info('subagent', 'workers_complete', { runId, succeeded, failed: results.length - succeeded, totalWorkerTokens: workerTokens });

      // Step 3: Aggregate
      logger.info('subagent', 'aggregating', { runId });
      const final = await this.aggregateResults(task, results);

      const totalDuration = Date.now() - startTime;
      const totalTokens = workerTokens + (final.tokens || 0);

      // Save final result
      this.db.prepare(`
        UPDATE subtask_runs
        SET results = ?, final_result = ?, status = 'completed',
            total_tokens = ?, total_duration_ms = ?, model = ?, completed_at = datetime('now')
        WHERE id = ?
      `).run(
        JSON.stringify(results.map(r => ({ subtask: r.subtask, length: r.text.length, tokens: r.tokens }))),
        final.text, totalTokens, totalDuration, ollama.DEFAULT_MODEL, runId
      );

      // Save final result as shared knowledge for future use
      if (memory) {
        try {
          memory.saveSharedKnowledge(task, final.text.slice(0, 500), 'subagent_result');
        } catch { /* non-critical */ }
      }

      logger.info('subagent', 'run_complete', { runId, subtaskCount: subtasks.length, succeeded, totalTokens, totalDurationMs: totalDuration });

      return {
        runId,
        task,
        subtasks,
        workerResults: results.map(r => ({
          subtask: r.subtask,
          text: r.text,
          tokens: r.tokens,
          durationMs: r.durationMs,
        })),
        finalResult: final.text,
        totalTokens,
        totalDurationMs: totalDuration,
      };
    } catch (err) {
      this.db.prepare(`UPDATE subtask_runs SET status = 'failed' WHERE id = ?`).run(runId);
      logger.error('subagent', 'run_failed', { runId, error: err.message });
      throw err;
    }
  }

  // Get run status
  getRun(runId) {
    return this.db.prepare(`SELECT * FROM subtask_runs WHERE id = ?`).get(runId);
  }

  // List recent runs
  listRuns(limit = 20) {
    return this.db.prepare(`SELECT id, parent_task, status, total_tokens, total_duration_ms, created_at FROM subtask_runs ORDER BY created_at DESC LIMIT ?`).all(limit);
  }
}

module.exports = SubagentOrchestrator;
