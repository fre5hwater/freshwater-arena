import React, { useState, useEffect, useCallback } from 'react';

const API = '/api';
const SECTION_STYLE = { marginBottom: 12, fontSize: 14, color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.05em' };

function GovernanceDashboard() {
  const [configs, setConfigs] = useState([]);
  const [governance, setGovernance] = useState([]);
  const [tokenStats, setTokenStats] = useState(null);
  const [poolStatus, setPoolStatus] = useState([]);
  const [goals, setGoals] = useState([]);
  const [pendingApprovals, setPendingApprovals] = useState([]);
  const [recentApprovals, setRecentApprovals] = useState([]);
  const [loading, setLoading] = useState(true);
  const [editingBudget, setEditingBudget] = useState(null);
  const [budgetValue, setBudgetValue] = useState('');
  const [days, setDays] = useState(7);
  const [tab, setTab] = useState('overview');
  const [newGoal, setNewGoal] = useState({ title: '', description: '', priority: 5 });
  const [toolsHealth, setToolsHealth] = useState(null);

  const fetchAll = useCallback(async () => {
    try {
      const [configRes, govRes, statsRes, poolRes, goalsRes, approvalsRes, toolsRes] = await Promise.all([
        fetch(`${API}/webhook/agents/config`).then(r => r.json()),
        fetch(`${API}/webhook/governance`).then(r => r.json()),
        fetch(`${API}/webhook/stats/tokens?days=${days}`).then(r => r.json()),
        fetch(`${API}/webhook/pool`).then(r => r.json()),
        fetch(`${API}/webhook/governance/goals`).then(r => r.json()),
        fetch(`${API}/webhook/governance/approvals`).then(r => r.json()),
        fetch(`${API}/tools/health`).then(r => r.json()),
      ]);
      if (configRes.success) setConfigs(configRes.configs);
      if (govRes.success) setGovernance(govRes.agents);
      if (statsRes.success) setTokenStats(statsRes);
      if (poolRes.success) setPoolStatus(poolRes.servers);
      if (goalsRes.success) setGoals(goalsRes.goals);
      if (approvalsRes.success) {
        setPendingApprovals(approvalsRes.pending || []);
        setRecentApprovals(approvalsRes.recent || []);
      }
      if (toolsRes.success) setToolsHealth(toolsRes.services);
    } catch (err) {
      console.error('Failed to fetch governance data:', err);
    } finally {
      setLoading(false);
    }
  }, [days]);

  useEffect(() => {
    fetchAll();
    const interval = setInterval(fetchAll, 15000);
    return () => clearInterval(interval);
  }, [fetchAll]);

  const toggleAgent = async (name, currentEnabled) => {
    await fetch(`${API}/webhook/governance/${name}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: !currentEnabled }),
    });
    fetchAll();
  };

  const saveBudget = async (name) => {
    await fetch(`${API}/webhook/governance/${name}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ daily_token_budget: parseInt(budgetValue) || 0 }),
    });
    setEditingBudget(null);
    setBudgetValue('');
    fetchAll();
  };

  const addGoal = async () => {
    if (!newGoal.title.trim()) return;
    await fetch(`${API}/webhook/governance/goals`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newGoal),
    });
    setNewGoal({ title: '', description: '', priority: 5 });
    fetchAll();
  };

  const updateGoalStatus = async (id, status) => {
    await fetch(`${API}/webhook/governance/goals/${id}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    });
    fetchAll();
  };

  const deleteGoal = async (id) => {
    await fetch(`${API}/webhook/governance/goals/${id}`, { method: 'DELETE' });
    fetchAll();
  };

  const handleApproval = async (id, action) => {
    await fetch(`${API}/webhook/governance/approvals/${id}/${action}`, { method: 'PUT' });
    fetchAll();
  };

  const totalTokens = tokenStats?.summary?.reduce((sum, s) => sum + (s.total_tokens || 0), 0) || 0;
  const totalCalls = tokenStats?.summary?.reduce((sum, s) => sum + (s.calls || 0), 0) || 0;

  if (loading) {
    return (
      <>
        <div className="page-header"><h2>Governance</h2></div>
        <div className="page-body"><div className="spinner" style={{ width: 24, height: 24, margin: '40px auto' }} /></div>
      </>
    );
  }

  const tabs = [
    { id: 'overview', label: 'Overview' },
    { id: 'orgchart', label: 'Org Chart' },
    { id: 'goals', label: `Goals (${goals.filter(g => g.status === 'active').length})` },
    { id: 'approvals', label: `Approvals${pendingApprovals.length ? ` (${pendingApprovals.length})` : ''}` },
    { id: 'agents', label: 'Agents' },
    { id: 'tokens', label: 'Tokens' },
  ];

  return (
    <>
      <div className="page-header">
        <h2>Paperclip Governance</h2>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          {pendingApprovals.length > 0 && (
            <span style={{ background: 'var(--red)', color: 'white', padding: '2px 8px', borderRadius: 10, fontSize: 11, fontWeight: 700 }}>
              {pendingApprovals.length} pending
            </span>
          )}
          <button className="btn btn-secondary btn-sm" onClick={fetchAll}>Refresh</button>
        </div>
      </div>

      <div className="page-body" style={{ padding: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column' }}>

        {/* Tab Bar */}
        <div style={{ display: 'flex', gap: 0, borderBottom: '1px solid var(--border)', padding: '0 16px', background: 'var(--bg-card)' }}>
          {tabs.map(t => (
            <button key={t.id} onClick={() => setTab(t.id)} style={{
              padding: '10px 16px', fontSize: 13, fontWeight: tab === t.id ? 600 : 400,
              color: tab === t.id ? 'var(--accent)' : 'var(--text-muted)',
              background: 'none', border: 'none', cursor: 'pointer',
              borderBottom: tab === t.id ? '2px solid var(--accent)' : '2px solid transparent',
            }}>{t.label}</button>
          ))}
        </div>

        <div style={{ padding: 16, flex: 1, overflowY: 'auto' }}>

          {/* ========== OVERVIEW TAB ========== */}
          {tab === 'overview' && (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12, marginBottom: 20 }}>
                <div className="gov-card">
                  <div className="gov-card-label">Total Tokens ({days}d)</div>
                  <div className="gov-card-value">{totalTokens.toLocaleString()}</div>
                </div>
                <div className="gov-card">
                  <div className="gov-card-label">API Calls ({days}d)</div>
                  <div className="gov-card-value">{totalCalls.toLocaleString()}</div>
                </div>
                <div className="gov-card">
                  <div className="gov-card-label">Active Agents</div>
                  <div className="gov-card-value">{governance.filter(a => a.enabled).length} / {governance.length}</div>
                </div>
                <div className="gov-card">
                  <div className="gov-card-label">Active Goals</div>
                  <div className="gov-card-value">{goals.filter(g => g.status === 'active').length}</div>
                </div>
                <div className="gov-card">
                  <div className="gov-card-label">Pending Approvals</div>
                  <div className="gov-card-value" style={{ color: pendingApprovals.length ? 'var(--red)' : 'var(--green)' }}>
                    {pendingApprovals.length}
                  </div>
                </div>
                <div className="gov-card">
                  <div className="gov-card-label">Server Pool</div>
                  <div className="gov-card-value">{poolStatus.filter(s => s.healthy).length}/{poolStatus.length} healthy</div>
                </div>
              </div>

              <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 16 }}>
                <select value={days} onChange={(e) => setDays(Number(e.target.value))} className="agent-select">
                  <option value={1}>24h</option><option value={7}>7 days</option><option value={30}>30 days</option>
                </select>
              </div>

              {/* Quick pool view */}
              <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                {poolStatus.map((s, i) => (
                  <div key={i} className="gov-card" style={{ flex: '1 1 200px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                      <span style={{ color: s.healthy ? 'var(--green)' : 'var(--red)', fontSize: 14 }}>&#9679;</span>
                      <span style={{ fontSize: 13, fontWeight: 600 }}>{s.url.replace('http://', '')}</span>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                      {s.activeRequests} active{s.loadedModel && <> &middot; {s.loadedModel}</>}
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}

          {/* ========== ORG CHART TAB ========== */}
          {tab === 'orgchart' && (
            <>
              <h3 style={SECTION_STYLE}>System Architecture</h3>
              <div className="gov-card" style={{ padding: 24, textAlign: 'center' }}>
                {/* Top: Orchestrator */}
                <div style={{ display: 'inline-block', padding: '12px 24px', background: 'var(--accent)', color: 'white', borderRadius: 8, fontWeight: 700, fontSize: 15 }}>
                  Iverson
                </div>
                <div style={{ width: 2, height: 24, background: 'var(--border)', margin: '0 auto' }} />

                {/* Second level: Backend */}
                <div style={{ display: 'inline-block', padding: '10px 20px', background: 'var(--bg-hover)', border: '2px solid var(--accent)', borderRadius: 8, fontWeight: 600, fontSize: 13 }}>
                  Backend Orchestrator (Node.js)
                </div>
                <div style={{ display: 'flex', justifyContent: 'center', gap: 0, margin: '0 auto', width: 'fit-content' }}>
                  <div style={{ width: 120, height: 24, borderLeft: '2px solid var(--border)', borderBottom: '2px solid var(--border)' }} />
                  <div style={{ width: 2, height: 24, background: 'var(--border)' }} />
                  <div style={{ width: 120, height: 24, borderRight: '2px solid var(--border)', borderBottom: '2px solid var(--border)' }} />
                </div>

                {/* Third level: Agents + Services + External */}
                <div style={{ display: 'flex', justifyContent: 'center', gap: 16, flexWrap: 'wrap', marginTop: 4 }}>
                  {/* Agents column */}
                  <div className="gov-card" style={{ minWidth: 200, textAlign: 'left' }}>
                    <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 8, color: 'var(--accent)' }}>LLM Agents</div>
                    {configs.map(c => (
                      <div key={c.agent_name} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '4px 0', fontSize: 12 }}>
                        <span style={{ color: c.enabled ? 'var(--green)' : 'var(--red)' }}>&#9679;</span>
                        <strong>{c.agent_name}</strong>
                        <span style={{ color: 'var(--text-muted)' }}>{c.model}</span>
                      </div>
                    ))}
                    <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 6, borderTop: '1px solid var(--border)', paddingTop: 6 }}>
                      Pool: {poolStatus.length} servers &middot; Governance: budgets + gates
                    </div>
                  </div>

                  {/* Services column */}
                  <div className="gov-card" style={{ minWidth: 200, textAlign: 'left' }}>
                    <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 8, color: '#7c3aed' }}>Local Services</div>
                    {[
                      { name: 'SearXNG', desc: 'Web Search', ok: true },
                      { name: 'Piper TTS', desc: 'Neural Voice', ok: toolsHealth?.tts },
                      { name: 'Whisper STT', desc: 'Speech-to-Text', ok: toolsHealth?.stt },
                      { name: 'Tesseract OCR', desc: 'Image Text', ok: toolsHealth?.ocr },
                      { name: 'Piston', desc: 'Code Sandbox', ok: toolsHealth?.code_sandbox },
                      { name: 'n8n', desc: 'Workflows', ok: true },
                    ].map(svc => (
                      <div key={svc.name} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '4px 0', fontSize: 12 }}>
                        <span style={{ color: svc.ok ? 'var(--green)' : 'var(--red)' }}>&#9679;</span>
                        <strong>{svc.name}</strong>
                        <span style={{ color: 'var(--text-muted)' }}>{svc.desc}</span>
                      </div>
                    ))}
                  </div>

                  {/* External column */}
                  <div className="gov-card" style={{ minWidth: 200, textAlign: 'left' }}>
                    <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 8, color: 'var(--green)' }}>External APIs (Free)</div>
                    {[
                      { name: 'Pollinations', desc: 'Image Generation' },
                      { name: 'Jina Reader', desc: 'URL Content' },
                      { name: 'Web Speech API', desc: 'Browser STT' },
                      { name: 'SpeechSynthesis', desc: 'Browser TTS' },
                    ].map(ext => (
                      <div key={ext.name} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '4px 0', fontSize: 12 }}>
                        <span style={{ color: 'var(--green)' }}>&#9679;</span>
                        <strong>{ext.name}</strong>
                        <span style={{ color: 'var(--text-muted)' }}>{ext.desc}</span>
                      </div>
                    ))}
                    <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 6, borderTop: '1px solid var(--border)', paddingTop: 6 }}>
                      Zero cost &middot; No API keys &middot; No local storage
                    </div>
                  </div>
                </div>
              </div>
            </>
          )}

          {/* ========== GOALS TAB ========== */}
          {tab === 'goals' && (
            <>
              <h3 style={SECTION_STYLE}>Mission Alignment</h3>

              {/* Add Goal Form */}
              <div className="gov-card" style={{ marginBottom: 16, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
                <div style={{ flex: '2 1 200px' }}>
                  <label style={{ fontSize: 11, color: 'var(--text-muted)', display: 'block', marginBottom: 4 }}>Goal Title</label>
                  <input
                    type="text" value={newGoal.title} onChange={e => setNewGoal(g => ({ ...g, title: e.target.value }))}
                    placeholder="e.g. Reduce average response time below 30s"
                    style={{ width: '100%', padding: '8px 10px', background: 'var(--bg-input)', border: '1px solid var(--border)', borderRadius: 6, color: 'var(--text-primary)', fontSize: 13 }}
                    onKeyDown={e => { if (e.key === 'Enter') addGoal(); }}
                  />
                </div>
                <div style={{ flex: '3 1 200px' }}>
                  <label style={{ fontSize: 11, color: 'var(--text-muted)', display: 'block', marginBottom: 4 }}>Description</label>
                  <input
                    type="text" value={newGoal.description} onChange={e => setNewGoal(g => ({ ...g, description: e.target.value }))}
                    placeholder="Details, success criteria..."
                    style={{ width: '100%', padding: '8px 10px', background: 'var(--bg-input)', border: '1px solid var(--border)', borderRadius: 6, color: 'var(--text-primary)', fontSize: 13 }}
                  />
                </div>
                <div>
                  <label style={{ fontSize: 11, color: 'var(--text-muted)', display: 'block', marginBottom: 4 }}>Priority</label>
                  <select value={newGoal.priority} onChange={e => setNewGoal(g => ({ ...g, priority: Number(e.target.value) }))} className="agent-select">
                    <option value={1}>Critical</option>
                    <option value={3}>High</option>
                    <option value={5}>Normal</option>
                    <option value={7}>Low</option>
                    <option value={9}>Aspirational</option>
                  </select>
                </div>
                <button className="btn btn-primary btn-sm" onClick={addGoal} disabled={!newGoal.title.trim()} style={{ padding: '8px 16px' }}>
                  Add Goal
                </button>
              </div>

              {/* Goals List */}
              {goals.length === 0 ? (
                <div style={{ textAlign: 'center', padding: 32, color: 'var(--text-muted)' }}>
                  No goals defined yet. Add your first mission objective above.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {goals.map(g => {
                    const priorityColors = { 1: 'var(--red)', 3: '#f59e0b', 5: 'var(--accent)', 7: 'var(--text-muted)', 9: 'var(--text-muted)' };
                    const priorityLabels = { 1: 'CRITICAL', 3: 'HIGH', 5: 'NORMAL', 7: 'LOW', 9: 'ASPIRATIONAL' };
                    return (
                      <div key={g.id} className="gov-agent-row" style={{ opacity: g.status === 'completed' ? 0.6 : 1 }}>
                        <div style={{ flex: 1 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <span style={{ fontSize: 10, fontWeight: 700, color: priorityColors[g.priority] || 'var(--text-muted)', textTransform: 'uppercase' }}>
                              {priorityLabels[g.priority] || 'P' + g.priority}
                            </span>
                            <span style={{ fontWeight: 600, fontSize: 14, textDecoration: g.status === 'completed' ? 'line-through' : 'none' }}>
                              {g.title}
                            </span>
                            {g.status !== 'active' && (
                              <span style={{ fontSize: 10, padding: '2px 6px', borderRadius: 4, background: g.status === 'completed' ? 'var(--green)' : 'var(--yellow)', color: 'white', fontWeight: 700 }}>
                                {g.status.toUpperCase()}
                              </span>
                            )}
                          </div>
                          {g.description && <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>{g.description}</div>}
                        </div>
                        <div style={{ display: 'flex', gap: 4 }}>
                          {g.status === 'active' && (
                            <button className="btn btn-sm" onClick={() => updateGoalStatus(g.id, 'completed')}
                              style={{ padding: '4px 8px', fontSize: 11, background: 'var(--green)', color: 'white', border: 'none', borderRadius: 4, cursor: 'pointer' }}>
                              Complete
                            </button>
                          )}
                          {g.status === 'active' && (
                            <button className="btn btn-sm" onClick={() => updateGoalStatus(g.id, 'paused')}
                              style={{ padding: '4px 8px', fontSize: 11, background: 'var(--yellow)', color: 'white', border: 'none', borderRadius: 4, cursor: 'pointer' }}>
                              Pause
                            </button>
                          )}
                          {g.status === 'paused' && (
                            <button className="btn btn-sm" onClick={() => updateGoalStatus(g.id, 'active')}
                              style={{ padding: '4px 8px', fontSize: 11, background: 'var(--accent)', color: 'white', border: 'none', borderRadius: 4, cursor: 'pointer' }}>
                              Resume
                            </button>
                          )}
                          <button className="btn btn-sm" onClick={() => deleteGoal(g.id)}
                            style={{ padding: '4px 8px', fontSize: 11, background: 'var(--bg-hover)', color: 'var(--text-muted)', border: '1px solid var(--border)', borderRadius: 4, cursor: 'pointer' }}>
                            Delete
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {/* ========== APPROVALS TAB ========== */}
          {tab === 'approvals' && (
            <>
              <h3 style={SECTION_STYLE}>Pending Approvals</h3>
              {pendingApprovals.length === 0 ? (
                <div className="gov-card" style={{ textAlign: 'center', padding: 24, color: 'var(--text-muted)' }}>
                  No actions pending approval. All clear.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 24 }}>
                  {pendingApprovals.map(a => (
                    <div key={a.id} className="gov-agent-row" style={{ borderColor: 'var(--yellow)' }}>
                      <div style={{ flex: 1 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <span style={{ fontSize: 10, fontWeight: 700, padding: '2px 6px', borderRadius: 4, background: 'var(--yellow)', color: 'white' }}>
                            {a.action_type.replace('_', ' ').toUpperCase()}
                          </span>
                          <span style={{ fontWeight: 600, fontSize: 13 }}>{a.description}</span>
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
                          {a.agent_name && <>Agent: {a.agent_name} &middot; </>}
                          Est. tokens: {a.estimated_tokens || '?'} &middot; Requested: {new Date(a.created_at).toLocaleString()}
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button onClick={() => handleApproval(a.id, 'approve')}
                          style={{ padding: '6px 14px', fontSize: 12, fontWeight: 700, background: 'var(--green)', color: 'white', border: 'none', borderRadius: 6, cursor: 'pointer' }}>
                          Approve
                        </button>
                        <button onClick={() => handleApproval(a.id, 'reject')}
                          style={{ padding: '6px 14px', fontSize: 12, fontWeight: 700, background: 'var(--red)', color: 'white', border: 'none', borderRadius: 6, cursor: 'pointer' }}>
                          Reject
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <h3 style={SECTION_STYLE}>Recent Approval History</h3>
              {recentApprovals.length === 0 ? (
                <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>No approval history yet.</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {recentApprovals.map(a => (
                    <div key={a.id} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '6px 12px', fontSize: 12 }}>
                      <span style={{
                        minWidth: 70, fontWeight: 700, fontSize: 10, padding: '2px 6px', borderRadius: 4, textAlign: 'center',
                        background: a.status === 'approved' ? 'var(--green)' : a.status === 'rejected' ? 'var(--red)' : 'var(--yellow)', color: 'white',
                      }}>
                        {a.status.toUpperCase()}
                      </span>
                      <span style={{ flex: 1, color: 'var(--text-secondary)' }}>{a.description}</span>
                      <span style={{ color: 'var(--text-muted)', fontSize: 11 }}>{a.action_type}</span>
                      <span style={{ color: 'var(--text-muted)', fontSize: 11 }}>{a.reviewed_at ? new Date(a.reviewed_at).toLocaleString() : 'pending'}</span>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {/* ========== AGENTS TAB ========== */}
          {tab === 'agents' && (
            <>
              <h3 style={SECTION_STYLE}>Agent Control</h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {configs.map(config => {
                  const gov = governance.find(g => g.agent === config.agent_name) || {};
                  const agentStats = tokenStats?.byAgent?.filter(s => s.agent_name === config.agent_name) || [];
                  const agentTokens = agentStats.reduce((sum, s) => sum + (s.total_tokens || 0), 0);
                  const budgetPct = gov.dailyBudget > 0 ? Math.round((gov.todayUsed / gov.dailyBudget) * 100) : null;
                  return (
                    <div key={config.agent_name} className="gov-agent-row">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flex: 1 }}>
                        <button className={`gov-toggle ${config.enabled ? 'on' : 'off'}`} onClick={() => toggleAgent(config.agent_name, config.enabled)}>
                          {config.enabled ? 'ON' : 'OFF'}
                        </button>
                        <div style={{ flex: 1 }}>
                          <div style={{ fontWeight: 600, fontSize: 14 }}>{config.agent_name}</div>
                          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                            {config.model} &middot; temp {config.temperature} &middot; max {config.max_tokens}
                          </div>
                        </div>
                      </div>
                      <div style={{ textAlign: 'right', minWidth: 100 }}>
                        <div style={{ fontSize: 14, fontWeight: 600 }}>{agentTokens.toLocaleString()}</div>
                        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{days}d tokens</div>
                      </div>
                      <div style={{ minWidth: 140, textAlign: 'right' }}>
                        {editingBudget === config.agent_name ? (
                          <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                            <input type="number" value={budgetValue} onChange={e => setBudgetValue(e.target.value)}
                              placeholder="0=unlim" style={{ width: 70, padding: '3px 6px', fontSize: 12, background: 'var(--bg-input)', border: '1px solid var(--border)', borderRadius: 4, color: 'var(--text-primary)' }}
                              onKeyDown={e => { if (e.key === 'Enter') saveBudget(config.agent_name); }} autoFocus />
                            <button className="btn btn-primary btn-sm" onClick={() => saveBudget(config.agent_name)} style={{ padding: '3px 8px', fontSize: 11 }}>Set</button>
                          </div>
                        ) : (
                          <div onClick={() => { setEditingBudget(config.agent_name); setBudgetValue(gov.dailyBudget || ''); }} style={{ cursor: 'pointer' }} title="Click to edit">
                            {gov.dailyBudget > 0 ? (
                              <>
                                <div style={{ fontSize: 12 }}>{gov.todayUsed?.toLocaleString()} / {gov.dailyBudget?.toLocaleString()}</div>
                                <div style={{ height: 4, borderRadius: 2, background: 'var(--bg-hover)', marginTop: 4 }}>
                                  <div style={{ height: '100%', borderRadius: 2, width: `${Math.min(100, budgetPct || 0)}%`,
                                    background: (budgetPct || 0) > 90 ? 'var(--red)' : (budgetPct || 0) > 70 ? 'var(--yellow)' : 'var(--green)' }} />
                                </div>
                              </>
                            ) : (
                              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>No limit</div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {/* ========== TOKENS TAB ========== */}
          {tab === 'tokens' && (
            <>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 16 }}>
                <select value={days} onChange={e => setDays(Number(e.target.value))} className="agent-select">
                  <option value={1}>24h</option><option value={7}>7 days</option><option value={30}>30 days</option>
                </select>
              </div>

              {tokenStats?.daily?.length > 0 && (
                <>
                  <h3 style={SECTION_STYLE}>Daily Token Usage</h3>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 24 }}>
                    {tokenStats.daily.map(d => {
                      const max = Math.max(...tokenStats.daily.map(x => x.total_tokens || 1));
                      return (
                        <div key={d.date} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <span style={{ fontSize: 12, color: 'var(--text-muted)', minWidth: 80 }}>{d.date}</span>
                          <div style={{ flex: 1, height: 16, background: 'var(--bg-hover)', borderRadius: 4, overflow: 'hidden' }}>
                            <div style={{ height: '100%', borderRadius: 4, width: `${((d.total_tokens||0)/max)*100}%`, background: 'linear-gradient(90deg, var(--accent) 0%, #7c3aed 100%)' }} />
                          </div>
                          <span style={{ fontSize: 12, color: 'var(--text-secondary)', minWidth: 100, textAlign: 'right' }}>
                            {(d.total_tokens||0).toLocaleString()} ({d.calls})
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}

              {tokenStats?.bySession?.length > 0 && (
                <>
                  <h3 style={SECTION_STYLE}>By Session Type</h3>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 8 }}>
                    {tokenStats.bySession.map(s => (
                      <div key={s.session_type} className="gov-card">
                        <div className="gov-card-label">{s.session_type || 'unknown'}</div>
                        <div className="gov-card-value" style={{ fontSize: 16 }}>{(s.total_tokens||0).toLocaleString()}</div>
                        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{s.calls} calls</div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </>
          )}

        </div>
      </div>
    </>
  );
}

export default GovernanceDashboard;
