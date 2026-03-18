import React from 'react';

function Sidebar({ view, onChangeView, rounds, activeRoundId, onSelectRound, onNewRound, agents, onSelectAgent, selectedAgent, chatConversations = [], activeChatId, onSelectChat, onNewChat }) {
  return (
    <div className="sidebar">
      <div className="sidebar-header">
        <h1>Iverson</h1>
        <p>Multi-Agent AI System</p>
      </div>

      <div className="sidebar-nav">
        <div
          className={`nav-item ${view === 'arena' ? 'active' : ''}`}
          onClick={() => onNewRound()}
        >
          <span className="icon">&#9876;</span> Arena
        </div>
        <div
          className={`nav-item ${view === 'chat' && !activeChatId ? 'active' : ''}`}
          onClick={() => onNewChat()}
        >
          <span className="icon">&#128172;</span> Chat
        </div>
        <div
          className={`nav-item ${view === 'voice' ? 'active' : ''}`}
          onClick={() => onChangeView('voice')}
        >
          <span className="icon">&#127908;</span> Voice
        </div>
        <div
          className={`nav-item ${view === 'imagegen' ? 'active' : ''}`}
          onClick={() => onChangeView('imagegen')}
        >
          <span className="icon">&#127912;</span> Images
        </div>
        <div
          className={`nav-item ${view === 'videostudio' ? 'active' : ''}`}
          onClick={() => onChangeView('videostudio')}
        >
          <span className="icon">&#127916;</span> Video
        </div>
        <div
          className={`nav-item ${view === 'leaderboard' ? 'active' : ''}`}
          onClick={() => onChangeView('leaderboard')}
        >
          <span className="icon">&#9733;</span> Leaderboard
        </div>
        <div
          className={`nav-item ${view === 'governance' ? 'active' : ''}`}
          onClick={() => onChangeView('governance')}
        >
          <span className="icon">&#128203;</span> Governance
        </div>
        <div
          className={`nav-item ${view === 'system' ? 'active' : ''}`}
          onClick={() => onChangeView('system')}
        >
          <span className="icon">&#9881;</span> System
        </div>

        <div className="nav-divider" />

        <div className="nav-label">Agents</div>
        {agents.map(a => (
          <div
            key={a.name}
            className={`nav-item ${view === 'agent' && selectedAgent === a.name ? 'active' : ''}`}
            onClick={() => onSelectAgent(a.name)}
          >
            <span className="icon">&#9679;</span>
            <span>{a.name}</span>
            {a.memoryCount > 0 && (
              <span className="badge badge-blue" style={{ marginLeft: 'auto', fontSize: 10 }}>
                {a.memoryCount}
              </span>
            )}
          </div>
        ))}

        <div className="nav-divider" />

        <div className="nav-label">Chat History</div>
      </div>

      <div className="round-list">
        {chatConversations.length === 0 && (
          <div style={{ padding: '12px', fontSize: 12, color: 'var(--text-muted)' }}>
            No chat threads yet. Start one in Chat!
          </div>
        )}
        {chatConversations.map(c => (
          <div
            key={c.id}
            className={`round-list-item ${activeChatId === c.id ? 'active' : ''}`}
            onClick={() => onSelectChat(c.id)}
          >
            <div className="round-prompt">{c.title || 'Untitled'}</div>
            <div className="round-meta">
              {c.agent_name} &middot; {c.message_count} msgs
            </div>
          </div>
        ))}

        <div className="nav-divider" style={{ margin: '8px 12px' }} />

        <div style={{ padding: '0 12px 4px', fontSize: 11, fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
          Round History
        </div>
        {rounds.length === 0 && (
          <div style={{ padding: '12px', fontSize: 12, color: 'var(--text-muted)' }}>
            No rounds yet. Start one in the Arena!
          </div>
        )}
        {rounds.map(r => (
          <div
            key={r.id}
            className={`round-list-item ${activeRoundId === r.id ? 'active' : ''}`}
            onClick={() => onSelectRound(r.id)}
          >
            <div className="round-prompt">{r.prompt}</div>
            <div className="round-meta">
              {r.id} &middot; {r.status}
              {r.winner && ` \u00b7 ${r.winner}`}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export default Sidebar;
