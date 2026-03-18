import React, { useState, useEffect } from 'react';

const API = '/api';

function Leaderboard({ onSelectAgent }) {
  const [leaderboard, setLeaderboard] = useState([]);
  const [statistics, setStatistics] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function fetch_data() {
      try {
        const [lbRes, statsRes] = await Promise.all([
          fetch(`${API}/rounds/~/leaderboard`),
          fetch(`${API}/rounds/~/statistics`),
        ]);
        const lbData = await lbRes.json();
        const statsData = await statsRes.json();

        if (lbData.success) setLeaderboard(lbData.leaderboard);
        if (statsData.success) setStatistics(statsData.statistics);
      } catch (err) {
        console.error('Failed to load leaderboard:', err);
      } finally {
        setLoading(false);
      }
    }
    fetch_data();
    const interval = setInterval(fetch_data, 10000);
    return () => clearInterval(interval);
  }, []);

  const getRankBadge = (index) => {
    if (index === 0) return <span className="badge badge-gold">1st</span>;
    if (index === 1) return <span className="badge badge-silver">2nd</span>;
    if (index === 2) return <span className="badge badge-bronze">3rd</span>;
    return <span className="badge">{index + 1}th</span>;
  };

  if (loading) {
    return (
      <>
        <div className="page-header"><h2>Leaderboard</h2></div>
        <div className="page-body">
          <div className="empty-state"><div className="spinner" style={{ width: 24, height: 24 }} /></div>
        </div>
      </>
    );
  }

  return (
    <>
      <div className="page-header">
        <h2>Leaderboard</h2>
        {statistics && (
          <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
            {statistics.completedRounds} / {statistics.totalRounds} rounds completed
          </span>
        )}
      </div>
      <div className="page-body">
        {leaderboard.length === 0 ? (
          <div className="empty-state">
            <div className="icon">&#9733;</div>
            <h3>No scores yet</h3>
            <p>Complete a competition round in the Arena to see the leaderboard.</p>
          </div>
        ) : (
          <div className="card">
            <table className="leaderboard-table">
              <thead>
                <tr>
                  <th>Rank</th>
                  <th>Agent</th>
                  <th>Points</th>
                  <th>Wins</th>
                  <th>2nd</th>
                  <th>3rd</th>
                  <th>Rounds</th>
                  <th>Avg</th>
                </tr>
              </thead>
              <tbody>
                {leaderboard.map((entry, i) => (
                  <tr
                    key={entry.agent_name}
                    style={{ cursor: 'pointer' }}
                    onClick={() => onSelectAgent(entry.agent_name)}
                  >
                    <td>{getRankBadge(i)}</td>
                    <td style={{ fontWeight: 600 }}>{entry.agent_name}</td>
                    <td style={{ fontWeight: 600 }}>{entry.total_points}</td>
                    <td style={{ color: 'var(--gold)' }}>{entry.wins}</td>
                    <td style={{ color: 'var(--silver)' }}>{entry.runner_ups}</td>
                    <td style={{ color: 'var(--bronze)' }}>{entry.losses}</td>
                    <td>{entry.rounds_played}</td>
                    <td>{entry.avg_points}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Recent rounds */}
        {statistics && statistics.recentRounds && statistics.recentRounds.length > 0 && (
          <div className="card" style={{ marginTop: 16 }}>
            <div className="card-header">
              <span className="card-title">Recent Rounds</span>
            </div>
            {statistics.recentRounds.map(r => (
              <div key={r.id} style={{
                padding: '8px 0',
                borderBottom: '1px solid var(--border)',
                fontSize: 13,
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}>
                <div>
                  <span style={{ color: 'var(--text-muted)', fontSize: 11, marginRight: 8 }}>{r.id}</span>
                  <span>{r.prompt?.slice(0, 60)}{r.prompt?.length > 60 ? '...' : ''}</span>
                </div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  {r.winner && <span className="badge badge-gold">{r.winner}</span>}
                  <span className="badge badge-blue">{r.status}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}

export default Leaderboard;
