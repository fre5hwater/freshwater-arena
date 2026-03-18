const ollama = require('./ollama');
const logger = require('./logger');

// --- Vector math for cosine similarity ---
function cosineSimilarity(a, b) {
  if (!a || !b || a.length !== b.length) return 0;
  let dot = 0, normA = 0, normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

// Serialize Float64Array → Buffer for SQLite BLOB storage
function vecToBuffer(vec) {
  return Buffer.from(new Float64Array(vec).buffer);
}

// Deserialize Buffer → Float64Array
function bufferToVec(buf) {
  if (!buf) return null;
  return Array.from(new Float64Array(buf.buffer, buf.byteOffset, buf.byteLength / 8));
}

class AgentMemory {
  constructor(db) {
    this.db = db;
    this.sessions = new Map();
    this._ensureEmbeddingColumn();
    this._ensureSharedKnowledge();
  }

  _ensureEmbeddingColumn() {
    try {
      this.db.prepare(`SELECT embedding FROM agent_memory LIMIT 1`).get();
    } catch {
      try {
        this.db.prepare(`ALTER TABLE agent_memory ADD COLUMN embedding BLOB`).run();
        logger.info('memory', 'added_embedding_column');
      } catch { /* column may already exist */ }
    }
  }

  _ensureSharedKnowledge() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS shared_knowledge (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        topic TEXT NOT NULL,
        content TEXT NOT NULL,
        source TEXT DEFAULT 'system',
        embedding BLOB,
        access_count INTEGER DEFAULT 0,
        created_at DATETIME DEFAULT (datetime('now'))
      )
    `);
    try {
      this.db.prepare(`SELECT source FROM shared_knowledge LIMIT 1`).get();
    } catch {
      try { this.db.prepare(`ALTER TABLE shared_knowledge ADD COLUMN source TEXT DEFAULT 'system'`).run(); } catch {}
    }
  }

  // --- Layer 1: Session Memory (temporary, in-process) ---

  getSession(agentName) {
    if (!this.sessions.has(agentName)) {
      this.sessions.set(agentName, []);
    }
    return this.sessions.get(agentName);
  }

  addToSession(agentName, content) {
    const session = this.getSession(agentName);
    session.push({ content, timestamp: new Date().toISOString() });
    if (session.length > 20) session.shift();
  }

  clearSession(agentName) {
    this.sessions.set(agentName, []);
  }

  // --- Layer 2: Daily Logs (raw capture, SQLite) ---

  logEvent(eventType, agentName, roundId, data) {
    this.db.prepare(`
      INSERT INTO daily_logs (event_type, agent_name, round_id, data) VALUES (?, ?, ?, ?)
    `).run(eventType, agentName, roundId, JSON.stringify(data));
  }

  getDailyLogs(agentName, limit = 50) {
    return this.db.prepare(`
      SELECT * FROM daily_logs WHERE agent_name = ? ORDER BY created_at DESC LIMIT ?
    `).all(agentName, limit).map(r => ({ ...r, data: JSON.parse(r.data) }));
  }

  // --- Layer 3: Curated Knowledge with Semantic Embeddings ---

  async saveMemory(agentName, roundId, content, type = 'learned') {
    let embeddingBuf = null;
    try {
      const result = await ollama.embed(content);
      if (result.embeddings && result.embeddings[0]) {
        embeddingBuf = vecToBuffer(result.embeddings[0]);
      }
    } catch (err) {
      logger.warn('memory', 'embed_on_save_failed', { agent: agentName, error: err.message });
    }

    this.db.prepare(`
      INSERT INTO agent_memory (agent_name, round_id, memory_type, content, embedding) VALUES (?, ?, ?, ?, ?)
    `).run(agentName, roundId, type, content, embeddingBuf);
  }

  // Synchronous save (no embedding) — for callers that can't await
  saveMemorySync(agentName, roundId, content, type = 'learned') {
    this.db.prepare(`
      INSERT INTO agent_memory (agent_name, round_id, memory_type, content) VALUES (?, ?, ?, ?)
    `).run(agentName, roundId, type, content);
  }

  // --- Layer 4: Shared Knowledge Base (cross-agent) ---

  saveSharedKnowledge(topic, content, source = 'system') {
    this.db.prepare(`
      INSERT INTO shared_knowledge (topic, content, source) VALUES (?, ?, ?)
    `).run(topic, content.slice(0, 1000), source);
    logger.info('memory', 'shared_knowledge_saved', { topic: topic.slice(0, 60), source });
  }

  getSharedKnowledge(query, count = 5) {
    // Keyword-based retrieval from shared knowledge (fast, no embed call)
    const keywords = query.toLowerCase().split(/\s+/).filter(w => w.length > 3).slice(0, 5);
    if (keywords.length === 0) {
      return this.db.prepare(`
        SELECT content FROM shared_knowledge ORDER BY created_at DESC LIMIT ?
      `).all(count).map(r => r.content);
    }

    // Score each row by keyword overlap
    const rows = this.db.prepare(`
      SELECT id, topic, content FROM shared_knowledge ORDER BY created_at DESC LIMIT 100
    `).all();

    const scored = rows.map(row => {
      const text = (row.topic + ' ' + row.content).toLowerCase();
      const hits = keywords.filter(k => text.includes(k)).length;
      return { ...row, score: hits };
    }).filter(r => r.score > 0).sort((a, b) => b.score - a.score);

    // Bump access count for retrieved rows
    const update = this.db.prepare(`UPDATE shared_knowledge SET access_count = access_count + 1 WHERE id = ?`);
    scored.slice(0, count).forEach(r => update.run(r.id));

    return scored.slice(0, count).map(r => r.content);
  }

  // Cross-agent learning: what did the winner do that others didn't?
  getWinnerInsights(agentName, count = 3) {
    const rows = this.db.prepare(`
      SELECT am.content FROM agent_memory am
      JOIN judgments j ON am.round_id = j.round_id
      WHERE am.agent_name = j.winner
        AND am.agent_name != ?
        AND am.memory_type = 'learned'
      ORDER BY am.created_at DESC LIMIT ?
    `).all(agentName, count);
    return rows.map(r => r.content);
  }

  getMemories(agentName, limit = 20) {
    return this.db.prepare(`
      SELECT id, agent_name, round_id, memory_type, content, created_at FROM agent_memory WHERE agent_name = ? ORDER BY created_at DESC LIMIT ?
    `).all(agentName, limit);
  }

  getMemoriesByType(agentName, type, limit = 10) {
    return this.db.prepare(`
      SELECT id, agent_name, round_id, memory_type, content, created_at FROM agent_memory WHERE agent_name = ? AND memory_type = ? ORDER BY created_at DESC LIMIT ?
    `).all(agentName, type, limit);
  }

  // --- Semantic Search: embed query → cosine similarity against stored vectors ---

  async semanticSearch(agentName, query, count = 5) {
    try {
      const queryResult = await ollama.embed(query);
      if (!queryResult.embeddings || !queryResult.embeddings[0]) {
        throw new Error('No embedding returned for query');
      }
      const queryVec = queryResult.embeddings[0];

      // Load all memories with embeddings for this agent
      const rows = this.db.prepare(`
        SELECT id, content, embedding FROM agent_memory
        WHERE agent_name = ? AND memory_type = 'learned' AND embedding IS NOT NULL
      `).all(agentName);

      if (rows.length === 0) {
        // No embedded memories — fall back to recency
        return this.getRecentLearningsSync(agentName, count);
      }

      // Score each memory by cosine similarity
      const scored = rows.map(row => {
        const memVec = bufferToVec(row.embedding);
        const sim = cosineSimilarity(queryVec, memVec);
        return { content: row.content, similarity: sim };
      });

      // Sort by similarity descending, return top-K
      scored.sort((a, b) => b.similarity - a.similarity);
      const topK = scored.slice(0, count).filter(s => s.similarity > 0.3);

      logger.info('memory', 'semantic_search', {
        agent: agentName,
        query: query.slice(0, 60),
        totalMemories: rows.length,
        returned: topK.length,
        topSimilarity: topK[0]?.similarity?.toFixed(3),
      });

      return topK.map(s => s.content);
    } catch (err) {
      logger.warn('memory', 'semantic_search_failed', { agent: agentName, error: err.message });
      return this.getRecentLearningsSync(agentName, count);
    }
  }

  // Recency-based fallback (synchronous)
  getRecentLearningsSync(agentName, count = 5) {
    return this.db.prepare(`
      SELECT content FROM agent_memory WHERE agent_name = ? AND memory_type = 'learned'
      ORDER BY created_at DESC LIMIT ?
    `).all(agentName, count).map(r => r.content);
  }

  // Async version: tries semantic search if query provided, otherwise recency
  async getRecentLearnings(agentName, count = 5, query = null) {
    if (query) {
      return this.semanticSearch(agentName, query, count);
    }
    return this.getRecentLearningsSync(agentName, count);
  }

  getAllAgentStats() {
    return this.db.prepare(`
      SELECT agent_name, COUNT(*) as memory_count,
        SUM(CASE WHEN embedding IS NOT NULL THEN 1 ELSE 0 END) as embedded_count,
        MAX(created_at) as last_memory_at
      FROM agent_memory GROUP BY agent_name
    `).all();
  }

  searchMemories(agentName, keyword) {
    return this.db.prepare(`
      SELECT id, agent_name, round_id, memory_type, content, created_at FROM agent_memory WHERE agent_name = ? AND content LIKE ? ORDER BY created_at DESC LIMIT 20
    `).all(agentName, `%${keyword}%`);
  }

  // --- Memory Consolidation: compress old memories into summaries ---
  async consolidateMemories(agentName, threshold = 20) {
    const memories = this.db.prepare(`
      SELECT id, content FROM agent_memory
      WHERE agent_name = ? AND memory_type = 'learned'
      ORDER BY created_at ASC
    `).all(agentName);

    if (memories.length < threshold) return { consolidated: false, reason: 'below_threshold' };

    // Take the oldest half and summarize them
    const toConsolidate = memories.slice(0, Math.floor(memories.length / 2));
    const texts = toConsolidate.map((m, i) => `${i + 1}. ${m.content}`).join('\n');

    try {
      const result = await ollama.chatCompletion([
        { role: 'system', content: 'You are a memory consolidator. Summarize these learnings into 3-5 key insights. Be concise.' },
        { role: 'user', content: `Consolidate these ${toConsolidate.length} memories for ${agentName}:\n${texts}` },
      ], { model: ollama.DEFAULT_MODEL, maxTokens: 256, timeout: 60000, agent: 'Consolidator', agentIndex: 0 });

      // Delete old memories and save the consolidated summary
      const del = this.db.prepare(`DELETE FROM agent_memory WHERE id = ?`);
      toConsolidate.forEach(m => del.run(m.id));

      this.saveMemorySync(agentName, 'consolidated', result.text, 'learned');

      logger.info('memory', 'consolidated', { agent: agentName, oldCount: toConsolidate.length, newSummary: result.text.slice(0, 100) });
      return { consolidated: true, removedCount: toConsolidate.length };
    } catch (err) {
      logger.warn('memory', 'consolidation_failed', { agent: agentName, error: err.message });
      return { consolidated: false, reason: err.message };
    }
  }

  getSharedKnowledgeStats() {
    return this.db.prepare(`
      SELECT COUNT(*) as total, SUM(access_count) as total_accesses,
        MAX(created_at) as last_added
      FROM shared_knowledge
    `).get();
  }
}

module.exports = AgentMemory;
