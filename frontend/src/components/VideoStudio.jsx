import React, { useState, useEffect, useCallback } from 'react';

const API = '/api';

function VideoStudio() {
  const [prompt, setPrompt] = useState('');
  const [quality, setQuality] = useState('balanced');
  const [generating, setGenerating] = useState(false);
  const [status, setStatus] = useState(null);
  const [videos, setVideos] = useState([]);
  const [error, setError] = useState(null);
  const [selectedVideo, setSelectedVideo] = useState(null);

  const qualities = [
    { id: 'draft', name: 'Draft', desc: '512x320, 3s' },
    { id: 'balanced', name: 'Balanced', desc: '768x512, 5s' },
    { id: 'high', name: 'High', desc: '864x512, 8s' },
    { id: 'ultra', name: 'Ultra', desc: '864x512, 8.5s' },
  ];

  const fetchVideos = useCallback(async () => {
    try {
      const res = await fetch(`${API}/tools/video/list`);
      const data = await res.json();
      if (data.success !== false && data.videos) {
        setVideos(data.videos);
      }
    } catch {}
  }, []);

  const pollStatus = useCallback(async () => {
    try {
      const res = await fetch(`${API}/tools/video/status`);
      const data = await res.json();
      if (data.success !== false) {
        setStatus(data);
        if (data.generating) {
          setGenerating(true);
        } else {
          if (generating) fetchVideos();
          setGenerating(false);
        }
      }
    } catch {}
  }, [fetchVideos, generating]);

  useEffect(() => {
    fetchVideos();
    pollStatus();
  }, [fetchVideos, pollStatus]);

  useEffect(() => {
    if (!generating) return;
    const interval = setInterval(pollStatus, 3000);
    return () => clearInterval(interval);
  }, [generating, pollStatus]);

  const generate = useCallback(async () => {
    if (!prompt.trim() || generating) return;
    setError(null);
    setGenerating(true);

    try {
      const res = await fetch(`${API}/tools/video/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: prompt.trim(), quality }),
      });
      const data = await res.json();
      if (!data.success) {
        setError(data.error || 'Generation failed');
        setGenerating(false);
      } else {
        setPrompt('');
        pollStatus();
      }
    } catch (err) {
      setError(err.message);
      setGenerating(false);
    }
  }, [prompt, quality, generating, pollStatus]);

  const deleteVideo = useCallback(async (name) => {
    try {
      await fetch(`${API}/tools/video/${name}`, { method: 'DELETE' });
      setVideos(prev => prev.filter(v => v.name !== name));
      if (selectedVideo?.name === name) setSelectedVideo(null);
    } catch {}
  }, [selectedVideo]);

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      generate();
    }
  };

  const videoUrl = (name) => `${API}/tools/video/download/${name}`;

  return (
    <>
      <div className="page-header">
        <h2>Video Studio</h2>
        <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
          Multi-Space T2V Pool (HuggingFace ZeroGPU)
        </span>
      </div>

      <div className="page-body" style={{ padding: 16, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 16 }}>

        {/* Controls */}
        <div className="img-controls">
          <textarea
            className="img-prompt-input"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Describe the video you want to generate..."
            rows={2}
            disabled={generating}
          />
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', gap: 4 }}>
              {qualities.map(q => (
                <button
                  key={q.id}
                  className={`btn btn-sm ${quality === q.id ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => setQuality(q.id)}
                  style={{ padding: '4px 10px', fontSize: 11 }}
                  title={q.desc}
                >
                  {q.name}
                </button>
              ))}
            </div>
            <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
              {qualities.find(q => q.id === quality)?.desc}
            </span>
            <button
              className="btn btn-primary"
              onClick={generate}
              disabled={generating || !prompt.trim()}
              style={{ marginLeft: 'auto' }}
            >
              {generating ? 'Generating...' : 'Generate Video'}
            </button>
          </div>
        </div>

        {/* Status */}
        {generating && status && (
          <div style={{
            padding: '12px 16px',
            background: 'rgba(59,130,246,0.08)',
            border: '1px solid var(--blue, #3b82f6)',
            borderRadius: 8,
            fontSize: 13,
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <div className="spinner" style={{
                width: 14, height: 14, border: '2px solid var(--blue, #3b82f6)',
                borderTopColor: 'transparent', borderRadius: '50%',
                animation: 'spin 1s linear infinite',
              }} />
              <strong>Generating video...</strong>
            </div>
            {status.prompt && (
              <div style={{ marginTop: 6, color: 'var(--text-muted)', fontSize: 12 }}>
                Prompt: {status.prompt?.slice(0, 80)}...
              </div>
            )}
            {status.quality && (
              <div style={{ color: 'var(--text-muted)', fontSize: 12 }}>
                Quality: {status.quality}
              </div>
            )}
          </div>
        )}

        {error && (
          <div style={{
            padding: '8px 12px',
            background: 'rgba(239,68,68,0.1)',
            border: '1px solid var(--red, #ef4444)',
            borderRadius: 6,
            fontSize: 13,
            color: 'var(--red, #ef4444)',
          }}>
            {error}
          </div>
        )}

        {/* Lightbox */}
        {selectedVideo && (
          <div className="img-lightbox" onClick={() => setSelectedVideo(null)}>
            <div className="img-lightbox-content" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '80vw' }}>
              <video
                src={videoUrl(selectedVideo.name)}
                controls
                autoPlay
                loop
                style={{ maxWidth: '80vw', maxHeight: '70vh', borderRadius: 8 }}
              />
              <div style={{ padding: '12px 0', color: 'var(--text-primary)', fontSize: 13, textAlign: 'center' }}>
                {selectedVideo.name}
                {selectedVideo.size && ` \u00b7 ${selectedVideo.size}`}
              </div>
              <div style={{ display: 'flex', gap: 8, justifyContent: 'center' }}>
                <a href={videoUrl(selectedVideo.name)} download className="btn btn-secondary btn-sm">Download</a>
                <button className="btn btn-secondary btn-sm" onClick={() => { deleteVideo(selectedVideo.name); }}>Delete</button>
                <button className="btn btn-secondary btn-sm" onClick={() => setSelectedVideo(null)}>Close</button>
              </div>
            </div>
          </div>
        )}

        {/* Gallery */}
        {videos.length === 0 && !generating ? (
          <div style={{ textAlign: 'center', padding: '40px 0', color: 'var(--text-muted)' }}>
            <div style={{ fontSize: 48, marginBottom: 12 }}>&#127916;</div>
            <div>Enter a prompt and click Generate to create videos</div>
            <div style={{ fontSize: 12, marginTop: 8 }}>
              Pool: DeepRat ZeroGPU + LTX-2.3 Turbo + LTX-Video 0.9.8 + FLUX slideshow
            </div>
          </div>
        ) : (
          <div className="img-gallery">
            {videos.map(v => (
              <div key={v.name} className="img-card" onClick={() => setSelectedVideo(v)}>
                <div className="img-card-preview" style={{ background: '#000', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <video
                    src={videoUrl(v.name)}
                    style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                    muted
                    preload="metadata"
                    onMouseEnter={(e) => e.target.play()}
                    onMouseLeave={(e) => { e.target.pause(); e.target.currentTime = 0; }}
                  />
                </div>
                <div className="img-card-info">
                  <div className="img-card-prompt">{v.name}</div>
                  <div className="img-card-meta">
                    {v.size || ''} {v.created ? `\u00b7 ${v.created}` : ''}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <style>{`
        @keyframes spin { to { transform: rotate(360deg); } }
      `}</style>
    </>
  );
}

export default VideoStudio;
