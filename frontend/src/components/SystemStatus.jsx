import React, { useState, useEffect } from 'react';

const API = '/api';

function SystemStatus() {
  const [health, setHealth] = useState(null);
  const [toolHealth, setToolHealth] = useState(null);
  const [models, setModels] = useState([]);
  const [pool, setPool] = useState([]);
  const [containers, setContainers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [pulling, setPulling] = useState(false);
  const [pullModel, setPullModel] = useState('');

  useEffect(() => {
    async function fetchStatus() {
      try {
        const [healthRes, toolHealthRes, modelsRes, poolRes, dockerRes] = await Promise.all([
          fetch(`${API}/health`),
          fetch(`${API}/tools/health`),
          fetch(`${API}/models`),
          fetch(`${API}/webhook/pool`),
          fetch(`${API}/docker/status`),
        ]);
        const healthData = await healthRes.json();
        const toolHealthData = await toolHealthRes.json();
        const modelsData = await modelsRes.json();
        const poolData = await poolRes.json();
        const dockerData = await dockerRes.json();

        setHealth(healthData);
        setToolHealth(toolHealthData);
        if (modelsData.success) setModels(modelsData.models);
        if (poolData.success) setPool(poolData.servers);
        if (dockerData.success) setContainers(dockerData.containers);
      } catch (err) {
        console.error('Failed to load status:', err);
      } finally {
        setLoading(false);
      }
    }
    fetchStatus();
    const interval = setInterval(fetchStatus, 15000);
    return () => clearInterval(interval);
  }, []);

  const handlePullModel = async () => {
    if (!pullModel.trim()) return;
    setPulling(true);
    try {
      await fetch(`${API}/models/pull`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: pullModel }),
      });
      setPullModel('');
      // Refresh models after a delay
      setTimeout(async () => {
        const res = await fetch(`${API}/models`);
        const data = await res.json();
        if (data.success) setModels(data.models);
      }, 3000);
    } catch (err) {
      console.error('Pull failed:', err);
    } finally {
      setPulling(false);
    }
  };

  if (loading) {
    return (
      <>
        <div className="page-header"><h2>System</h2></div>
        <div className="page-body">
          <div className="empty-state"><div className="spinner" style={{ width: 24, height: 24 }} /></div>
        </div>
      </>
    );
  }

  return (
    <>
      <div className="page-header">
        <h2>System</h2>
        <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
          100% Free &middot; Unlimited &middot; Local
        </span>
      </div>
      <div className="page-body">
        {/* Service health */}
        <div className="card">
          <div className="card-header">
            <span className="card-title">Core Services</span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
            <ServiceTile name="API" status={health?.status === 'ok'} detail="Backend engine" />
            <ServiceTile name="Ollama" status={health?.services?.ollama} detail="LLM inference" />
            <ServiceTile name="SearXNG" status={health?.services?.searxng} detail="Search engine" />
            <ServiceTile name="Piston" status={health?.services?.piston} detail="Code sandbox" />
            <ServiceTile name="n8n" status={health?.services?.n8n} detail="Workflows" />
            <ServiceTile name="Video T2V" status={health?.services?.video_generator} detail="Video generation" />
          </div>
        </div>

        {/* Tool services */}
        <div className="card">
          <div className="card-header">
            <span className="card-title">Tool Services</span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
            <ServiceTile name="Images" status={toolHealth?.services?.pollinations} detail="Pollinations.ai" />
            <ServiceTile name="URL Reader" status={toolHealth?.services?.jina_reader} detail="Jina Reader" />
            <ServiceTile name="OCR" status={toolHealth?.services?.ocr} detail="Tesseract.js" />
            <ServiceTile name="Code Exec" status={toolHealth?.services?.code_sandbox} detail="Piston sandbox" />
            <ServiceTile name="Video Gen" status={toolHealth?.services?.video_generator} detail="T2V Pipeline v3" />
          </div>
        </div>

        {/* Docker containers */}
        {containers.length > 0 && (
          <div className="card">
            <div className="card-header">
              <span className="card-title">Docker Containers</span>
              <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>{containers.filter(c => c.name?.startsWith('arena-') || c.name === 't2v-processor').length} Iverson containers</span>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 8 }}>
              {containers
                .filter(c => c.name?.startsWith('arena-') || c.name === 't2v-processor')
                .map(c => (
                <div key={c.name} style={{
                  padding: '8px 12px',
                  background: 'var(--bg-hover)',
                  borderRadius: 6,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  fontSize: 12,
                }}>
                  <span className={`status-dot ${c.status?.includes('Up') ? 'green' : 'red'}`} />
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 600, fontSize: 12 }}>{c.name}</div>
                    <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>{c.status}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Models */}
        <div className="card">
          <div className="card-header">
            <span className="card-title">Ollama Models</span>
          </div>
          {models.length === 0 ? (
            <div style={{ fontSize: 13, color: 'var(--text-muted)', padding: 8 }}>
              No models loaded. Pull one below.
            </div>
          ) : (
            models.map(m => (
              <div key={m.name} style={{
                padding: '8px 0',
                borderBottom: '1px solid var(--border)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                fontSize: 13,
              }}>
                <span style={{ fontWeight: 600 }}>{m.name}</span>
                <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>
                  {(m.size / 1024 / 1024 / 1024).toFixed(1)} GB
                </span>
              </div>
            ))
          )}

          <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
            <input
              className="input"
              placeholder="Model name (e.g. mistral:latest)"
              value={pullModel}
              onChange={(e) => setPullModel(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handlePullModel()}
              style={{ flex: 1 }}
            />
            <button
              className="btn btn-primary btn-sm"
              onClick={handlePullModel}
              disabled={pulling || !pullModel.trim()}
            >
              {pulling ? <span className="spinner" /> : 'Pull'}
            </button>
          </div>
        </div>

        {/* Ollama Pool */}
        {pool.length > 0 && (
          <div className="card">
            <div className="card-header">
              <span className="card-title">Ollama Pool</span>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
              {pool.map((s, i) => (
                <div key={i} style={{
                  padding: 12,
                  background: 'var(--bg-hover)',
                  borderRadius: 8,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                }}>
                  <span className={`status-dot ${s.healthy ? 'green' : 'red'}`} />
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 13 }}>{s.url.replace('http://', '')}</div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      {s.activeRequests} active &middot; {s.consecutiveFailures} failures
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Info */}
        <div className="card">
          <div className="card-header">
            <span className="card-title">About</span>
          </div>
          <div style={{ fontSize: 13, lineHeight: 1.8, color: 'var(--text-secondary)' }}>
            <div><strong>Iverson</strong> &mdash; Multi-Agent AI System</div>
            <div>Everything runs locally via Docker. No API keys, no usage limits, no costs.</div>
            <div style={{ marginTop: 8, fontSize: 12, color: 'var(--text-muted)' }}>
              Ollama (LLM) &middot; SearXNG (Search) &middot; Piston (Code) &middot; n8n (Workflows) &middot; T2V Pipeline (Video) &middot; Pollinations (Images) &middot; Jina (URL Reader) &middot; Tesseract (OCR) &middot; SQLite (DB) &middot; React (UI)
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

function ServiceTile({ name, status, detail }) {
  return (
    <div style={{
      padding: 12,
      background: 'var(--bg-hover)',
      borderRadius: 8,
      display: 'flex',
      alignItems: 'center',
      gap: 10,
    }}>
      <span className={`status-dot ${status ? 'green' : 'red'}`} />
      <div>
        <div style={{ fontWeight: 600, fontSize: 13 }}>{name}</div>
        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{detail}</div>
      </div>
    </div>
  );
}

export default SystemStatus;
