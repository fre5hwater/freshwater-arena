import React, { useState, useEffect } from 'react';

const API = '/api';

function AgentDetail({ agentName }) {
  const [agent, setAgent] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!agentName) return;
    setLoading(true);

    async function fetchAgent() {
      try {
        const res = await fetch(`${API}/agents/${agentName}`);
        const data = await res.json();
        if (data.success) setAgent(data);
      } catch (err) {
        console.error('Failed to load agent:', err);
      } finally {
        setLoading(false);
      }
    }
    fetchAgent();
  }, [agentName]);

  if (!agentName) {
    return (
      <>
        <div className="page-header"><h2>Agent Detail</h2></div>
        <div className="page-body">
          <div className="empty-state">
            <div className="icon">&#9679;</div>
            <h3>Select an agent</h3>
            <p>Click an agent in the sidebar to view their history and memories.</p>
          </div>
        </div>
      </>
    );
  }

  if (loading) {
    return (
      <>
        <div className="page-header"><h2>{agentName}</h2></div>
        <div className="page-body">
          <div className="empty-state"><div className="spinner" style={{ width: 24, height: 24 }} /></div>
        </div>
      </>
    );
  }

  const history = agent?.history || [];
  const memories = agent?.memories || [];
  const learnings = agent?.recentLearnings || [];

  return (
    <>
      <div className="page-header">
        <h2>{agentName}</h2>
        <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
          {history.length} rounds &middot; {memories.length} memories
        </span>
      </div>
      <div className="page-body">
        {/* Recent learnings */}
        {learnings.length > 0 && (
          <div className="card">
            <div className="card-header">
              <span className="card-title">Recent Learnings</span>
            </div>
            {learnings.map((learning, i) => (
              <div key={i} style={{
                padding: '8px 12px',
                marginBottom: 8,
                background: 'rgba(74, 108, 247, 0.08)',
                borderRadius: 6,
                fontSize: 13,
                lineHeight: 1.5,
                borderLeft: '3px solid var(--accent)',
              }}>
                {learning}
              </div>
            ))}
          </div>
        )}

        {/* Round history */}
        <div className="card">
          <div className="card-header">
            <span className="card-title">Round History</span>
          </div>
          {history.length === 0 ? (
            <div style={{ fontSize: 13, color: 'var(--text-muted)', padding: 12 }}>
              No rounds yet.
            </div>
          ) : (
            <table className="leaderboard-table">
              <thead>
                <tr>
                  <th>Round</th>
                  <th>Prompt</th>
                  <th>Rank</th>
                  <th>Points</th>
                </tr>
              </thead>
              <tbody>
                {history.map((h, i) => (
                  <tr key={i}>
                    <td style={{ fontSize: 11, color: 'var(--text-muted)' }}>{h.round_id}</td>
                    <td>{h.prompt?.slice(0, 50)}{h.prompt?.length > 50 ? '...' : ''}</td>
                    <td>
                      {h.rank === 1 && <span className="badge badge-gold">1st</span>}
                      {h.rank === 2 && <span className="badge badge-silver">2nd</span>}
                      {h.rank === 3 && <span className="badge badge-bronze">3rd</span>}
                    </td>
                    <td style={{ fontWeight: 600 }}>{h.points}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* Curated memories */}
        {memories.length > 0 && (
          <div className="card">
            <div className="card-header">
              <span className="card-title">Curated Memory ({memories.length})</span>
            </div>
            {memories.map(m => (
              <div key={m.id} style={{
                padding: '8px 0',
                borderBottom: '1px solid var(--border)',
                fontSize: 12,
              }}>
                <div style={{ color: 'var(--text-muted)', fontSize: 10, marginBottom: 2 }}>
                  {m.memory_type} &middot; Round {m.round_id} &middot; {m.created_at}
                </div>
                <div style={{ lineHeight: 1.5 }}>{m.content}</div>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}

export default AgentDetail;
