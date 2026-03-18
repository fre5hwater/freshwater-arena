const logger = require('./logger');
const { v4: uuidv4 } = require('uuid');

/**
 * Governance Service — Paperclip-inspired agent control
 * 
 * Features:
 * - Per-agent daily token budgets with automatic throttling
 * - Agent enable/disable with enforcement
 * - Budget status reporting
 * - Goal alignment — mission statement + task-to-goal tracing
 * - Approval gates — manual approval before high-cost operations
 */

class Governance {
  constructor(db) {
    this.db = db;
    this._ensureBudgetColumn();
    this._ensureTables();
  }

  // Migration: add daily_token_budget column if missing (existing DBs)
  _ensureBudgetColumn() {
    try {
      const cols = this.db.prepare(`PRAGMA table_info(agent_config)`).all();
      if (!cols.find(c => c.name === 'daily_token_budget')) {
        this.db.exec(`ALTER TABLE agent_config ADD COLUMN daily_token_budget INTEGER DEFAULT 0`);
        logger.info('governance', 'migration_applied', { column: 'daily_token_budget' });
      }
    } catch {
      // Column already exists or table doesn't exist yet
    }
  }

  /**
   * Check if an agent is allowed to make a request
   * Returns { allowed, reason } 
   */
  checkAgent(agentName) {
    const config = this.db.prepare(`SELECT * FROM agent_config WHERE agent_name = ?`).get(agentName);
    if (!config) return { allowed: true, reason: 'no_config' };

    // Check enabled
    if (config.enabled === 0) {
      return { allowed: false, reason: 'agent_disabled', agent: agentName };
    }

    // Check daily token budget (0 = unlimited)
    if (config.daily_token_budget > 0) {
      const usage = this.getDailyUsage(agentName);
      if (usage.totalTokens >= config.daily_token_budget) {
        return {
          allowed: false,
          reason: 'budget_exceeded',
          agent: agentName,
          used: usage.totalTokens,
          budget: config.daily_token_budget,
        };
      }
    }

    return { allowed: true };
  }

  /**
   * Get today's token usage for an agent
   */
  getDailyUsage(agentName) {
    const row = this.db.prepare(`
      SELECT 
        COALESCE(SUM(total_tokens), 0) as totalTokens,
        COUNT(*) as calls
      FROM token_stats 
      WHERE agent_name = ? AND DATE(created_at) = DATE('now')
    `).get(agentName);
    return row || { totalTokens: 0, calls: 0 };
  }

  /**
   * Get budget status for all agents
   */
  getAllBudgetStatus() {
    const configs = this.db.prepare(`SELECT * FROM agent_config ORDER BY agent_name`).all();
    return configs.map(c => {
      const usage = this.getDailyUsage(c.agent_name);
      return {
        agent: c.agent_name,
        enabled: !!c.enabled,
        dailyBudget: c.daily_token_budget || 0,
        todayUsed: usage.totalTokens,
        todayCalls: usage.calls,
        budgetRemaining: c.daily_token_budget > 0
          ? Math.max(0, c.daily_token_budget - usage.totalTokens)
          : null, // null = unlimited
        budgetPercent: c.daily_token_budget > 0
          ? Math.round((usage.totalTokens / c.daily_token_budget) * 100)
          : 0,
      };
    });
  }

  /**
   * Set agent enabled/disabled
   */
  setEnabled(agentName, enabled) {
    this.db.prepare(`UPDATE agent_config SET enabled = ?, updated_at = datetime('now') WHERE agent_name = ?`)
      .run(enabled ? 1 : 0, agentName);
    logger.info('governance', enabled ? 'agent_enabled' : 'agent_disabled', { agent: agentName });
  }

  /**
   * Set daily token budget for an agent (0 = unlimited)
   */
  setBudget(agentName, dailyTokenBudget) {
    this.db.prepare(`UPDATE agent_config SET daily_token_budget = ?, updated_at = datetime('now') WHERE agent_name = ?`)
      .run(dailyTokenBudget, agentName);
    logger.info('governance', 'budget_set', { agent: agentName, budget: dailyTokenBudget });
  }

  // === GOAL ALIGNMENT ===

  _ensureTables() {
    try {
      this.db.exec(`CREATE TABLE IF NOT EXISTS goals (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        description TEXT,
        priority INTEGER DEFAULT 5,
        status TEXT DEFAULT 'active',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      )`);
      this.db.exec(`CREATE TABLE IF NOT EXISTS approval_queue (
        id TEXT PRIMARY KEY,
        action_type TEXT NOT NULL,
        description TEXT NOT NULL,
        agent_name TEXT,
        estimated_tokens INTEGER DEFAULT 0,
        payload TEXT,
        status TEXT DEFAULT 'pending',
        reviewed_at TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      )`);
    } catch {
      // Tables already exist
    }
  }

  getGoals() {
    return this.db.prepare(`SELECT * FROM goals ORDER BY priority ASC, created_at DESC`).all();
  }

  createGoal(title, description, priority = 5) {
    const id = uuidv4();
    this.db.prepare(`INSERT INTO goals (id, title, description, priority) VALUES (?, ?, ?, ?)`)
      .run(id, title, description || '', priority);
    logger.info('governance', 'goal_created', { id, title, priority });
    return this.db.prepare(`SELECT * FROM goals WHERE id = ?`).get(id);
  }

  updateGoal(id, updates) {
    const goal = this.db.prepare(`SELECT * FROM goals WHERE id = ?`).get(id);
    if (!goal) return null;
    const { title, description, priority, status } = updates;
    this.db.prepare(`UPDATE goals SET
      title = COALESCE(?, title),
      description = COALESCE(?, description),
      priority = COALESCE(?, priority),
      status = COALESCE(?, status),
      updated_at = datetime('now')
    WHERE id = ?`).run(title || null, description || null, priority || null, status || null, id);
    logger.info('governance', 'goal_updated', { id, updates });
    return this.db.prepare(`SELECT * FROM goals WHERE id = ?`).get(id);
  }

  deleteGoal(id) {
    const r = this.db.prepare(`DELETE FROM goals WHERE id = ?`).run(id);
    return r.changes > 0;
  }

  // === APPROVAL GATES ===

  /**
   * Request approval for a high-cost action.
   * Returns the approval record (status: 'pending').
   */
  requestApproval(actionType, description, agentName, estimatedTokens, payload) {
    const id = uuidv4();
    this.db.prepare(`INSERT INTO approval_queue (id, action_type, description, agent_name, estimated_tokens, payload)
      VALUES (?, ?, ?, ?, ?, ?)`)
      .run(id, actionType, description, agentName || null, estimatedTokens || 0, payload ? JSON.stringify(payload) : null);
    logger.info('governance', 'approval_requested', { id, actionType, agentName, estimatedTokens });
    return this.db.prepare(`SELECT * FROM approval_queue WHERE id = ?`).get(id);
  }

  /**
   * Check if an action requires approval based on token threshold.
   * Returns true if action needs gating.
   */
  requiresApproval(actionType, estimatedTokens) {
    // Gate any action that would use more than 500 tokens, or any arena/subagent action
    const HIGH_COST_TYPES = ['arena_round', 'subagent_run'];
    if (HIGH_COST_TYPES.includes(actionType)) return true;
    if (estimatedTokens > 500) return true;
    return false;
  }

  /**
   * Check if a specific action has been pre-approved.
   * For auto-triggered actions (autonomous, webhook), check pending queue.
   */
  isApproved(actionType, agentName) {
    const approval = this.db.prepare(`
      SELECT * FROM approval_queue
      WHERE action_type = ? AND (agent_name = ? OR agent_name IS NULL)
        AND status = 'approved'
        AND created_at >= datetime('now', '-1 hour')
      ORDER BY created_at DESC LIMIT 1
    `).get(actionType, agentName);
    return !!approval;
  }

  getPendingApprovals() {
    return this.db.prepare(`SELECT * FROM approval_queue WHERE status = 'pending' ORDER BY created_at DESC`).all();
  }

  getRecentApprovals(limit = 20) {
    return this.db.prepare(`SELECT * FROM approval_queue ORDER BY created_at DESC LIMIT ?`).all(limit);
  }

  approveAction(id) {
    this.db.prepare(`UPDATE approval_queue SET status = 'approved', reviewed_at = datetime('now') WHERE id = ?`).run(id);
    logger.info('governance', 'action_approved', { id });
    return this.db.prepare(`SELECT * FROM approval_queue WHERE id = ?`).get(id);
  }

  rejectAction(id) {
    this.db.prepare(`UPDATE approval_queue SET status = 'rejected', reviewed_at = datetime('now') WHERE id = ?`).run(id);
    logger.info('governance', 'action_rejected', { id });
    return this.db.prepare(`SELECT * FROM approval_queue WHERE id = ?`).get(id);
  }

  /**
   * Get full governance overview — agents, goals, pending approvals
   */
  getFullStatus() {
    return {
      agents: this.getAllBudgetStatus(),
      goals: this.getGoals(),
      pendingApprovals: this.getPendingApprovals(),
      recentApprovals: this.getRecentApprovals(10),
    };
  }
}

module.exports = Governance;
