import React, { useState } from 'react';

const API = '/api';

function JudgmentPanel({ roundId, agents, onJudged }) {
  const [winner, setWinner] = useState(null);
  const [runnerUp, setRunnerUp] = useState(null);
  const [lastPlace, setLastPlace] = useState(null);
  const [explanation, setExplanation] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const handleSlotClick = (agent) => {
    if (!winner) {
      setWinner(agent);
    } else if (!runnerUp && agent !== winner) {
      setRunnerUp(agent);
    } else if (!lastPlace && agent !== winner && agent !== runnerUp) {
      setLastPlace(agent);
    }
  };

  const handleReset = () => {
    setWinner(null);
    setRunnerUp(null);
    setLastPlace(null);
    setExplanation('');
    setError('');
  };

  const handleSubmit = async () => {
    if (!winner || !runnerUp || !lastPlace) {
      setError('Select all three positions');
      return;
    }

    setSubmitting(true);
    setError('');

    try {
      const res = await fetch(`${API}/rounds/${roundId}/judge`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          winner,
          runner_up: runnerUp,
          last_place: lastPlace,
          explanation,
        }),
      });

      const data = await res.json();
      if (data.success) {
        onJudged();
      } else {
        setError(data.error);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const getAgentStatus = (agent) => {
    if (agent === winner) return 'gold';
    if (agent === runnerUp) return 'silver';
    if (agent === lastPlace) return 'bronze';
    return null;
  };

  return (
    <div className="judgment-panel">
      <div className="card-header">
        <span className="card-title">Your Judgment</span>
        <button className="btn btn-secondary btn-sm" onClick={handleReset}>Reset</button>
      </div>

      <p style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 12 }}>
        Click agents in order: 1st winner, 2nd runner-up, 3rd last place
      </p>

      {/* Agent buttons */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap' }}>
        {agents.map(agent => {
          const status = getAgentStatus(agent);
          return (
            <button
              key={agent}
              className={`btn ${status ? `btn-${status}` : 'btn-secondary'}`}
              onClick={() => handleSlotClick(agent)}
              disabled={!!status}
            >
              {status === 'gold' && '\u{1F947} '}
              {status === 'silver' && '\u{1F948} '}
              {status === 'bronze' && '\u{1F949} '}
              {agent}
            </button>
          );
        })}
      </div>

      {/* Slots display */}
      <div className="judgment-agents">
        <div className={`judgment-slot ${winner ? 'filled gold' : ''}`}>
          <div className="slot-label">Winner</div>
          <div className="slot-agent">{winner || '...'}</div>
        </div>
        <div className={`judgment-slot ${runnerUp ? 'filled silver' : ''}`}>
          <div className="slot-label">Runner-up</div>
          <div className="slot-agent">{runnerUp || '...'}</div>
        </div>
        <div className={`judgment-slot ${lastPlace ? 'filled bronze' : ''}`}>
          <div className="slot-label">Last Place</div>
          <div className="slot-agent">{lastPlace || '...'}</div>
        </div>
      </div>

      {/* Explanation */}
      <textarea
        className="textarea"
        placeholder="Why did you rank them this way? (optional but helps agents learn)"
        value={explanation}
        onChange={(e) => setExplanation(e.target.value)}
        style={{ marginBottom: 12 }}
      />

      {error && <div style={{ color: 'var(--red)', fontSize: 12, marginBottom: 8 }}>{error}</div>}

      <button
        className="btn btn-primary"
        onClick={handleSubmit}
        disabled={submitting || !winner || !runnerUp || !lastPlace}
      >
        {submitting ? <span className="spinner" /> : 'Submit Judgment'}
      </button>
    </div>
  );
}

export default JudgmentPanel;
