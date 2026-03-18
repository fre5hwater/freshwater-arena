import React, { useState, useRef } from 'react';
import JudgmentPanel from './JudgmentPanel';
import ReflectionView from './ReflectionView';

const API = '/api';

function ArenaView({ activeRound, activeRoundId, onRoundCreated, onRefresh }) {
  const [prompt, setPrompt] = useState('');
  const [file, setFile] = useState(null);
  const [loading, setLoading] = useState(false);
  const [collecting, setCollecting] = useState(false);
  const [reflecting, setReflecting] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const fileRef = useRef(null);

  const handleCreateRound = async () => {
    if (!prompt.trim()) return;
    setLoading(true);
    setStatusMsg('Creating round...');
    try {
      const formData = new FormData();
      formData.append('prompt', prompt);
      if (file) formData.append('file', file);

      const res = await fetch(`${API}/rounds`, { method: 'POST', body: formData });
      const data = await res.json();
      if (data.success) {
        onRoundCreated(data.round);
        setPrompt('');
        setFile(null);
        setStatusMsg('Round created! Collecting responses...');
        // Auto-collect responses
        await handleCollect(data.round.id);
      } else {
        setStatusMsg(`Error: ${data.error}`);
      }
    } catch (err) {
      setStatusMsg(`Error: ${err.message}`);
    } finally {
      setLoading(false);
    }
  };

  const handleCollect = async (roundId) => {
    setCollecting(true);
    setStatusMsg('Agents are generating responses...');
    try {
      const res = await fetch(`${API}/rounds/${roundId}/collect`, { method: 'POST' });
      const data = await res.json();
      if (data.success) {
        setStatusMsg('All responses collected! Judge the results below.');
        onRefresh();
      } else {
        setStatusMsg(`Collection error: ${data.error}`);
      }
    } catch (err) {
      setStatusMsg(`Error: ${err.message}`);
    } finally {
      setCollecting(false);
    }
  };

  const handleReflect = async () => {
    if (!activeRoundId) return;
    setReflecting(true);
    setStatusMsg('Agents are self-reflecting...');
    try {
      const res = await fetch(`${API}/rounds/${activeRoundId}/reflect`, { method: 'POST' });
      const data = await res.json();
      if (data.success) {
        setStatusMsg('Reflections collected!');
        onRefresh();
      } else {
        setStatusMsg(`Reflection error: ${data.error}`);
      }
    } catch (err) {
      setStatusMsg(`Error: ${err.message}`);
    } finally {
      setReflecting(false);
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleCreateRound();
    }
  };

  // No active round — show new round prompt
  if (!activeRound) {
    return (
      <>
        <div className="page-header">
          <h2>Arena</h2>
        </div>
        <div className="page-body">
          <div className="empty-state">
            <div className="icon">&#9876;</div>
            <h3>Start a Competition Round</h3>
            <p>Enter a prompt below. All agents will compete to give the best response. You judge the winner.</p>
          </div>
        </div>
        <div className="prompt-area">
          <button
            className="file-upload-btn"
            onClick={() => fileRef.current?.click()}
            title="Attach file"
          >
            &#128206;
          </button>
          <input
            type="file"
            ref={fileRef}
            style={{ display: 'none' }}
            onChange={(e) => setFile(e.target.files[0])}
          />
          <textarea
            className="textarea"
            placeholder="Enter your prompt... (Shift+Enter for new line)"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={handleKeyDown}
            rows={1}
          />
          <button
            className="btn btn-primary"
            onClick={handleCreateRound}
            disabled={loading || !prompt.trim()}
          >
            {loading ? <span className="spinner" /> : 'Send'}
          </button>
        </div>
        {file && (
          <div style={{ padding: '4px 24px', fontSize: 11, color: 'var(--text-muted)' }}>
            Attached: {file.name}
            <span style={{ cursor: 'pointer', marginLeft: 8 }} onClick={() => setFile(null)}>&times;</span>
          </div>
        )}
      </>
    );
  }

  // Active round — show arena
  const responses = activeRound.responses || [];
  const hasResponses = responses.some(r => r.response_text);
  const isJudged = !!activeRound.judgment;
  const hasReflections = (activeRound.reflections || []).length > 0;

  return (
    <>
      <div className="page-header">
        <h2>Round {activeRound.id}</h2>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <span className="badge badge-blue">{activeRound.status}</span>
          {activeRound.mode === 'autonomous' && <span className="badge badge-green">auto</span>}
          {statusMsg && <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>{statusMsg}</span>}
        </div>
      </div>

      <div className="page-body">
        {/* Prompt display */}
        <div className="card">
          <div className="card-header">
            <span className="card-title">Prompt</span>
          </div>
          <div style={{ fontSize: 14, lineHeight: 1.6 }}>{activeRound.prompt}</div>
        </div>

        {/* Agent responses grid */}
        {collecting && (
          <div style={{ textAlign: 'center', padding: 40 }}>
            <div className="spinner" style={{ width: 24, height: 24 }} />
            <p style={{ marginTop: 12, color: 'var(--text-muted)', fontSize: 13 }}>
              Agents are thinking...
            </p>
          </div>
        )}

        {hasResponses && (
          <div className="arena-grid">
            {responses.map(r => (
              <div className="agent-card" key={r.agent_name}>
                <div className="agent-card-header">
                  <span>{r.agent_name}</span>
                  <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                    {r.duration_ms ? `${(r.duration_ms / 1000).toFixed(1)}s` : ''}
                  </span>
                </div>
                <div className={`agent-card-body ${r.response_text ? 'has-response' : ''}`}>
                  {r.response_text || r.error || 'No response'}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Judgment panel */}
        {hasResponses && !isJudged && activeRound.status === 'awaiting_judgment' && (
          <JudgmentPanel
            roundId={activeRound.id}
            agents={responses.filter(r => r.response_text).map(r => r.agent_name)}
            onJudged={() => onRefresh()}
          />
        )}

        {/* Judgment display */}
        {isJudged && (
          <div className="card">
            <div className="card-header">
              <span className="card-title">Judgment</span>
              {!hasReflections && (
                <button
                  className="btn btn-secondary btn-sm"
                  onClick={handleReflect}
                  disabled={reflecting}
                >
                  {reflecting ? <span className="spinner" /> : 'Collect Reflections'}
                </button>
              )}
            </div>
            <div className="judgment-agents">
              <div className="judgment-slot filled gold">
                <div className="slot-label">Winner</div>
                <div className="slot-agent">{activeRound.judgment.winner}</div>
              </div>
              <div className="judgment-slot filled silver">
                <div className="slot-label">Runner-up</div>
                <div className="slot-agent">{activeRound.judgment.runner_up}</div>
              </div>
              <div className="judgment-slot filled bronze">
                <div className="slot-label">Last Place</div>
                <div className="slot-agent">{activeRound.judgment.last_place}</div>
              </div>
            </div>
            {activeRound.judgment.explanation && (
              <div style={{ fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
                {activeRound.judgment.explanation}
              </div>
            )}
          </div>
        )}

        {/* Reflections */}
        {hasReflections && <ReflectionView reflections={activeRound.reflections} />}
      </div>

      {/* Prompt input for next round */}
      <div className="prompt-area">
        <button
          className="file-upload-btn"
          onClick={() => fileRef.current?.click()}
          title="Attach file"
        >
          &#128206;
        </button>
        <input
          type="file"
          ref={fileRef}
          style={{ display: 'none' }}
          onChange={(e) => setFile(e.target.files[0])}
        />
        <textarea
          className="textarea"
          placeholder="Start a new round... (Shift+Enter for new line)"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={handleKeyDown}
          rows={1}
        />
        <button
          className="btn btn-primary"
          onClick={handleCreateRound}
          disabled={loading || !prompt.trim()}
        >
          {loading ? <span className="spinner" /> : 'New Round'}
        </button>
      </div>
    </>
  );
}

export default ArenaView;
