import React, { useState, useCallback } from 'react';

const API = '/api';

function ImageGen() {
  const [prompt, setPrompt] = useState('');
  const [model, setModel] = useState('flux');
  const [width, setWidth] = useState(1024);
  const [height, setHeight] = useState(1024);
  const [gallery, setGallery] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [selectedImage, setSelectedImage] = useState(null);

  const models = [
    { id: 'flux', name: 'FLUX Schnell' },
    { id: 'flux-pro', name: 'FLUX Pro' },
    { id: 'flux-realism', name: 'Realism' },
    { id: 'flux-anime', name: 'Anime' },
    { id: 'flux-3d', name: '3D' },
    { id: 'turbo', name: 'Turbo' },
  ];

  const sizes = [
    { w: 512, h: 512, label: '512²' },
    { w: 768, h: 768, label: '768²' },
    { w: 1024, h: 1024, label: '1024²' },
    { w: 1024, h: 576, label: '16:9' },
    { w: 576, h: 1024, label: '9:16' },
  ];

  const generate = useCallback(async () => {
    if (!prompt.trim() || loading) return;
    setLoading(true);
    setError(null);

    try {
      const res = await fetch(`${API}/tools/image`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: prompt.trim(), model, width, height }),
      });
      const data = await res.json();
      if (data.success && data.imageUrl) {
        const entry = {
          id: Date.now(),
          prompt: prompt.trim(),
          model,
          width,
          height,
          url: data.imageUrl,
          timestamp: new Date().toLocaleTimeString(),
        };
        setGallery(prev => [entry, ...prev]);
        setPrompt('');
      } else {
        setError(data.error || 'Generation failed');
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [prompt, model, width, height, loading]);

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      generate();
    }
  };

  return (
    <>
      <div className="page-header">
        <h2>Image Generation</h2>
        <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>Powered by Pollinations.ai (free, no API key)</span>
      </div>

      <div className="page-body" style={{ padding: 16, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 16 }}>

        {/* Controls */}
        <div className="img-controls">
          <textarea
            className="img-prompt-input"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Describe the image you want to generate..."
            rows={2}
            disabled={loading}
          />
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <select value={model} onChange={(e) => setModel(e.target.value)} className="agent-select" style={{ minWidth: 120 }}>
              {models.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
            <div style={{ display: 'flex', gap: 4 }}>
              {sizes.map(s => (
                <button
                  key={s.label}
                  className={`btn btn-sm ${width === s.w && height === s.h ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => { setWidth(s.w); setHeight(s.h); }}
                  style={{ padding: '4px 8px', fontSize: 11 }}
                >
                  {s.label}
                </button>
              ))}
            </div>
            <button
              className="btn btn-primary"
              onClick={generate}
              disabled={loading || !prompt.trim()}
              style={{ marginLeft: 'auto' }}
            >
              {loading ? 'Generating...' : 'Generate'}
            </button>
          </div>
        </div>

        {error && (
          <div style={{ padding: '8px 12px', background: 'rgba(239,68,68,0.1)', border: '1px solid var(--red)', borderRadius: 6, fontSize: 13, color: 'var(--red)' }}>
            {error}
          </div>
        )}

        {/* Lightbox */}
        {selectedImage && (
          <div className="img-lightbox" onClick={() => setSelectedImage(null)}>
            <div className="img-lightbox-content" onClick={(e) => e.stopPropagation()}>
              <img src={selectedImage.url} alt={selectedImage.prompt} style={{ maxWidth: '90vw', maxHeight: '80vh', borderRadius: 8 }} />
              <div style={{ padding: '12px 0', color: 'var(--text-primary)', fontSize: 13, textAlign: 'center' }}>
                {selectedImage.prompt}
              </div>
              <div style={{ display: 'flex', gap: 8, justifyContent: 'center' }}>
                <a href={selectedImage.url} target="_blank" rel="noreferrer" className="btn btn-secondary btn-sm">Open Full Size</a>
                <button className="btn btn-secondary btn-sm" onClick={() => setSelectedImage(null)}>Close</button>
              </div>
            </div>
          </div>
        )}

        {/* Gallery */}
        {gallery.length === 0 && !loading ? (
          <div style={{ textAlign: 'center', padding: '40px 0', color: 'var(--text-muted)' }}>
            <div style={{ fontSize: 48, marginBottom: 12 }}>&#127912;</div>
            <div>Enter a prompt and click Generate to create images</div>
            <div style={{ fontSize: 12, marginTop: 8 }}>Models: FLUX, Realism, Anime, 3D, Turbo</div>
          </div>
        ) : (
          <div className="img-gallery">
            {gallery.map(img => (
              <div key={img.id} className="img-card" onClick={() => setSelectedImage(img)}>
                <div className="img-card-preview">
                  <img src={img.url} alt={img.prompt} loading="lazy" />
                </div>
                <div className="img-card-info">
                  <div className="img-card-prompt">{img.prompt}</div>
                  <div className="img-card-meta">{img.model} &middot; {img.width}x{img.height} &middot; {img.timestamp}</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}

export default ImageGen;
