import React from 'react';

function ReflectionView({ reflections }) {
  if (!reflections || reflections.length === 0) return null;

  return (
    <div className="card">
      <div className="card-header">
        <span className="card-title">Agent Reflections</span>
      </div>

      <div className="arena-grid">
        {reflections.map(r => (
          <div className="agent-card" key={r.agent_name}>
            <div className="agent-card-header">
              <span>{r.agent_name}</span>
              <span className="badge badge-blue">reflection</span>
            </div>
            <div className="agent-card-body has-response">
              {r.reflection_text}

              {r.questions && r.questions.trim() && (
                <div style={{
                  marginTop: 12,
                  padding: '8px 12px',
                  background: 'rgba(74, 108, 247, 0.1)',
                  borderRadius: 6,
                  borderLeft: '3px solid var(--accent)',
                  fontSize: 12,
                }}>
                  <strong style={{ color: 'var(--accent)' }}>Questions for you:</strong>
                  <div style={{ marginTop: 4 }}>{r.questions}</div>
                </div>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export default ReflectionView;
