import React, { useState, useRef, useEffect } from 'react';

const API = '/api';

function ChatView({ activeChatId, onConversationChange }) {
  const [message, setMessage] = useState('');
  const [agent, setAgent] = useState('Ollama');
  const [conversationId, setConversationId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(false);
  const [useSearch, setUseSearch] = useState(false);
  const [file, setFile] = useState(null);
  const [wallpaperUrl, setWallpaperUrl] = useState(null);
  const messagesEndRef = useRef(null);
  const fileRef = useRef(null);
  const wallpaperRef = useRef(null);

  const agents = ['Ollama', 'Llama2', 'GPT4All'];

  // Load wallpaper on mount
  useEffect(() => {
    fetch(`${API}/settings/wallpaper/status`)
      .then(r => r.json())
      .then(data => {
        if (data.hasWallpaper) setWallpaperUrl(`${API}/settings/wallpaper?t=${Date.now()}`);
      })
      .catch(() => {});
  }, []);

  const handleWallpaperUpload = async (e) => {
    const img = e.target.files?.[0];
    if (!img) return;
    e.target.value = '';
    const fd = new FormData();
    fd.append('wallpaper', img);
    try {
      const res = await fetch(`${API}/settings/wallpaper`, { method: 'POST', body: fd });
      const data = await res.json();
      if (data.success) setWallpaperUrl(`${API}/settings/wallpaper?t=${Date.now()}`);
    } catch (err) {
      console.error('Wallpaper upload failed:', err);
    }
  };

  const handleWallpaperRemove = async () => {
    try {
      await fetch(`${API}/settings/wallpaper`, { method: 'DELETE' });
      setWallpaperUrl(null);
    } catch (err) {
      console.error('Wallpaper remove failed:', err);
    }
  };

  // Load conversation from DB when activeChatId changes
  useEffect(() => {
    if (activeChatId) {
      setConversationId(activeChatId);
      fetch(`${API}/chat/conversations/${activeChatId}`)
        .then(r => r.json())
        .then(data => {
          if (data.success) {
            setAgent(data.conversation.agent_name || 'Ollama');
            setMessages(data.messages.map(m => ({
              role: m.role,
              content: m.content,
              model: m.model,
              tokens: m.tokens,
              durationMs: m.duration_ms,
              fileName: m.file_name,
            })));
          }
        })
        .catch(() => {});
    } else {
      setConversationId(null);
      setMessages([]);
    }
  }, [activeChatId]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const handleSend = async () => {
    if (!message.trim() || loading) return;
    const userMsg = message.trim();
    setMessage('');
    setMessages(prev => [...prev, { role: 'user', content: userMsg }]);
    setLoading(true);

    try {
      let res;
      if (file) {
        const formData = new FormData();
        formData.append('message', userMsg);
        formData.append('agent', agent);
        if (conversationId) formData.append('conversationId', conversationId);
        formData.append('useSearch', useSearch);
        formData.append('file', file);
        res = await fetch(`${API}/chat`, { method: 'POST', body: formData });
        setFile(null);
      } else {
        res = await fetch(`${API}/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: userMsg, agent, conversationId, useSearch }),
        });
      }
      const data = await res.json();

      if (data.success) {
        const isNew = !conversationId;
        if (isNew) setConversationId(data.conversationId);
        setMessages(prev => [...prev, {
          role: 'assistant',
          content: data.content,
          model: data.model,
          tokens: data.tokens,
          durationMs: data.durationMs,
        }]);
        // Notify parent so sidebar updates
        if (onConversationChange) onConversationChange(data.conversationId);
      } else {
        setMessages(prev => [...prev, { role: 'error', content: data.error }]);
      }
    } catch (err) {
      setMessages(prev => [...prev, { role: 'error', content: err.message }]);
    } finally {
      setLoading(false);
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleNewChat = () => {
    setConversationId(null);
    setMessages([]);
    if (onConversationChange) onConversationChange(null);
  };

  return (
    <>
      <div className="page-header">
        <h2>Chat</h2>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <select
            value={agent}
            onChange={(e) => setAgent(e.target.value)}
            className="agent-select"
          >
            {agents.map(a => <option key={a} value={a}>{a}</option>)}
          </select>
          <label className="search-toggle" title="Enable web search context">
            <input
              type="checkbox"
              checked={useSearch}
              onChange={(e) => setUseSearch(e.target.checked)}
            />
            <span style={{ fontSize: 12 }}>Web Search</span>
          </label>
          <button className="btn btn-secondary btn-sm" onClick={handleNewChat}>
            New Chat
          </button>
          <span style={{ width: 1, height: 20, background: 'var(--border)' }} />
          <button
            className="btn btn-secondary btn-sm"
            onClick={() => wallpaperRef.current?.click()}
            title="Set chat wallpaper"
            style={{ fontSize: 14, padding: '4px 8px' }}
          >&#128444;</button>
          {wallpaperUrl && (
            <button
              className="btn btn-secondary btn-sm"
              onClick={handleWallpaperRemove}
              title="Remove wallpaper"
              style={{ fontSize: 12, padding: '4px 8px', color: 'var(--red)' }}
            >&times;</button>
          )}
          <input
            type="file"
            ref={wallpaperRef}
            style={{ display: 'none' }}
            accept="image/*"
            onChange={handleWallpaperUpload}
          />
        </div>
      </div>

      <div className="page-body chat-body" style={wallpaperUrl ? {
        backgroundImage: `url(${wallpaperUrl})`,
        backgroundSize: 'cover',
        backgroundPosition: 'center',
        backgroundRepeat: 'no-repeat',
        position: 'relative',
      } : undefined}>
        {wallpaperUrl && (
          <div style={{
            position: 'absolute', inset: 0,
            background: 'rgba(10, 10, 15, 0.65)',
            backdropFilter: 'blur(1px)',
            pointerEvents: 'none',
            zIndex: 0,
          }} />
        )}
        {messages.length === 0 && (
          <div className="empty-state" style={{ position: 'relative', zIndex: 1 }}>
            <div className="icon">&#128172;</div>
            <h3>Chat with {agent}</h3>
            <p>Talk directly to a single agent. It remembers your conversation and can search the web for context.</p>
          </div>
        )}

        <div className="chat-messages" style={{ position: 'relative', zIndex: 1 }}>
          {messages.map((msg, i) => (
            <div key={i} className={`chat-message ${msg.role}`}>
              <div className="chat-bubble">
                {msg.role === 'user' && <div className="chat-sender">You</div>}
                {msg.role === 'assistant' && <div className="chat-sender">{agent}</div>}
                {msg.role === 'error' && <div className="chat-sender" style={{ color: 'var(--danger)' }}>Error</div>}
                <div className="chat-text">{msg.content}</div>
                {msg.tokens && (
                  <div className="chat-meta">
                    {msg.model} &middot; {msg.tokens} tokens &middot; {(msg.durationMs / 1000).toFixed(1)}s
                  </div>
                )}
              </div>
            </div>
          ))}
          {loading && (
            <div className="chat-message assistant">
              <div className="chat-bubble">
                <div className="chat-sender">{agent}</div>
                <div className="spinner" style={{ width: 16, height: 16 }} />
              </div>
            </div>
          )}
          <div ref={messagesEndRef} />
        </div>
      </div>

      <div className="prompt-area">
        <div style={{ display: 'flex', flexDirection: 'column', flex: 1, gap: 4 }}>
          {file && (
            <div style={{
              display: 'flex', alignItems: 'center', gap: 6,
              padding: '4px 8px', background: 'var(--bg-hover)',
              borderRadius: 6, fontSize: 12, color: 'var(--text-muted)',
            }}>
              <span>&#128206;</span>
              <span style={{ flex: 1 }}>{file.name} ({(file.size / 1024).toFixed(1)} KB)</span>
              <button
                onClick={() => setFile(null)}
                style={{ background: 'none', border: 'none', color: 'var(--danger)', cursor: 'pointer', fontSize: 14, padding: 0 }}
              >&times;</button>
            </div>
          )}
          <textarea
            className="textarea"
            placeholder={`Message ${agent}... (Shift+Enter for new line)`}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            onKeyDown={handleKeyDown}
            rows={1}
          />
        </div>
        <input
          type="file"
          ref={fileRef}
          style={{ display: 'none' }}
          accept=".txt,.md,.csv,.json,.js,.py,.html,.css,.xml,.yaml,.yml,.log,.sh,.sql,.ts,.jsx,.tsx"
          onChange={(e) => { if (e.target.files[0]) setFile(e.target.files[0]); e.target.value = ''; }}
        />
        <button
          className="btn btn-secondary"
          onClick={() => fileRef.current?.click()}
          disabled={loading}
          title="Attach a file"
          style={{ padding: '8px 10px', fontSize: 16 }}
        >
          &#128206;
        </button>
        <button
          className="btn btn-primary"
          onClick={handleSend}
          disabled={loading || !message.trim()}
        >
          {loading ? <span className="spinner" /> : 'Send'}
        </button>
      </div>
    </>
  );
}

export default ChatView;
