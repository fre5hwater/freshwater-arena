import React, { useState, useRef, useEffect, useCallback } from 'react';

const API = '/api';

const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
const speechSynthesis = window.speechSynthesis;

function VoiceChat() {
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(false);
  const [agent, setAgent] = useState('Ollama');
  const [useSearch, setUseSearch] = useState(true);
  const [conversationId, setConversationId] = useState(null);
  const [ttsEnabled, setTtsEnabled] = useState(true);
  const [mode, setMode] = useState('push'); // 'push' or 'continuous'
  const [volume, setVolume] = useState(0);
  const recognitionRef = useRef(null);
  const messagesEndRef = useRef(null);
  const volumeIntervalRef = useRef(null);
  const analyserRef = useRef(null);
  const mediaStreamRef = useRef(null);

  const agents = ['Ollama', 'Llama2', 'GPT4All'];
  const supported = !!SpeechRecognition;

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      stopListening();
      speechSynthesis?.cancel();
      if (audioRef.current) { audioRef.current.pause(); audioRef.current = null; }
    };
  }, []);

  const startVolumeMonitor = useCallback(async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      const audioCtx = new AudioContext();
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      analyserRef.current = analyser;

      const dataArray = new Uint8Array(analyser.frequencyBinCount);
      volumeIntervalRef.current = setInterval(() => {
        analyser.getByteFrequencyData(dataArray);
        const avg = dataArray.reduce((a, b) => a + b, 0) / dataArray.length;
        setVolume(Math.min(100, Math.round(avg * 1.5)));
      }, 100);
    } catch {
      // Mic permission denied — visual indicator won't work but speech still might
    }
  }, []);

  const stopVolumeMonitor = useCallback(() => {
    if (volumeIntervalRef.current) {
      clearInterval(volumeIntervalRef.current);
      volumeIntervalRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach(t => t.stop());
      mediaStreamRef.current = null;
    }
    setVolume(0);
  }, []);

  const [piperAvailable, setPiperAvailable] = useState(false);
  const audioRef = useRef(null);

  // Check if Piper TTS is available on mount
  useEffect(() => {
    fetch(`${API}/tools/tts/health`).then(r => r.json())
      .then(d => setPiperAvailable(d.success))
      .catch(() => setPiperAvailable(false));
  }, []);

  const cleanForSpeech = (text) => text
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/^[-*] /gm, '')
    .replace(/#{1,6}\s/g, '')
    .replace(/```[\s\S]*?```/g, 'code block omitted')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .slice(0, 1500);

  const speakWithPiper = useCallback(async (text) => {
    const clean = cleanForSpeech(text);
    setSpeaking(true);
    try {
      const res = await fetch(`${API}/tools/tts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: clean }),
      });
      if (!res.ok) throw new Error('Piper failed');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      audioRef.current = audio;
      audio.onended = () => { setSpeaking(false); URL.revokeObjectURL(url); };
      audio.onerror = () => { setSpeaking(false); URL.revokeObjectURL(url); };
      audio.play();
    } catch {
      setSpeaking(false);
      // Fallback to browser TTS
      speakWithBrowser(text);
    }
  }, []);

  const speakWithBrowser = useCallback((text) => {
    if (!speechSynthesis) return;
    speechSynthesis.cancel();
    const clean = cleanForSpeech(text);
    const utterance = new SpeechSynthesisUtterance(clean);
    utterance.rate = 1.05;
    utterance.pitch = 1.0;
    const voices = speechSynthesis.getVoices();
    const preferred = voices.find(v => v.name.includes('Google') || v.name.includes('Natural') || v.name.includes('Samantha'));
    if (preferred) utterance.voice = preferred;
    utterance.onstart = () => setSpeaking(true);
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);
    speechSynthesis.speak(utterance);
  }, []);

  const speakText = useCallback((text) => {
    if (!ttsEnabled) return;
    if (piperAvailable) {
      speakWithPiper(text);
    } else {
      speakWithBrowser(text);
    }
  }, [ttsEnabled, piperAvailable, speakWithPiper, speakWithBrowser]);

  const sendMessage = useCallback(async (text) => {
    if (!text.trim() || loading) return;
    setMessages(prev => [...prev, { role: 'user', content: text }]);
    setLoading(true);

    try {
      const res = await fetch(`${API}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: text, agent, conversationId, useSearch }),
      });
      const data = await res.json();

      if (data.success) {
        if (!conversationId) setConversationId(data.conversationId);
        setMessages(prev => [...prev, {
          role: 'assistant',
          content: data.content,
          model: data.model,
          tokens: data.tokens,
          durationMs: data.durationMs,
        }]);
        speakText(data.content);
      } else {
        setMessages(prev => [...prev, { role: 'error', content: data.error }]);
      }
    } catch (err) {
      setMessages(prev => [...prev, { role: 'error', content: err.message }]);
    } finally {
      setLoading(false);
    }
  }, [agent, conversationId, useSearch, loading, speakText]);

  const startListening = useCallback(() => {
    if (!supported || listening) return;

    speechSynthesis?.cancel();
    const recognition = new SpeechRecognition();
    recognition.continuous = mode === 'continuous';
    recognition.interimResults = true;
    recognition.lang = 'en-US';

    recognition.onstart = () => {
      setListening(true);
      startVolumeMonitor();
    };

    recognition.onresult = (event) => {
      let interim = '';
      let final = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        if (event.results[i].isFinal) {
          final += event.results[i][0].transcript;
        } else {
          interim += event.results[i][0].transcript;
        }
      }
      setTranscript(interim || final);
      if (final) {
        setTranscript('');
        sendMessage(final);
      }
    };

    recognition.onerror = (event) => {
      if (event.error !== 'aborted') {
        console.warn('Speech recognition error:', event.error);
      }
      setListening(false);
      stopVolumeMonitor();
    };

    recognition.onend = () => {
      setListening(false);
      stopVolumeMonitor();
      setTranscript('');
    };

    recognitionRef.current = recognition;
    recognition.start();
  }, [supported, listening, mode, startVolumeMonitor, stopVolumeMonitor, sendMessage]);

  const stopListening = useCallback(() => {
    if (recognitionRef.current) {
      recognitionRef.current.stop();
      recognitionRef.current = null;
    }
    setListening(false);
    stopVolumeMonitor();
    setTranscript('');
  }, [stopVolumeMonitor]);

  const toggleListening = () => {
    if (listening) {
      stopListening();
    } else {
      startListening();
    }
  };

  const handleNewChat = () => {
    setConversationId(null);
    setMessages([]);
    speechSynthesis?.cancel();
  };

  if (!supported) {
    return (
      <>
        <div className="page-header">
          <h2>Voice Chat</h2>
        </div>
        <div className="page-body">
          <div className="empty-state">
            <div className="icon">&#127908;</div>
            <h3>Browser Not Supported</h3>
            <p>Voice chat requires Chrome or Edge. Your browser does not support the Web Speech API.</p>
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      <div className="page-header">
        <h2>Voice Chat</h2>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <select value={agent} onChange={(e) => setAgent(e.target.value)} className="agent-select">
            {agents.map(a => <option key={a} value={a}>{a}</option>)}
          </select>
          <label className="search-toggle" title="Enable web search">
            <input type="checkbox" checked={useSearch} onChange={(e) => setUseSearch(e.target.checked)} />
            <span style={{ fontSize: 12 }}>Search</span>
          </label>
          <label className="search-toggle" title="Read responses aloud">
            <input type="checkbox" checked={ttsEnabled} onChange={(e) => setTtsEnabled(e.target.checked)} />
            <span style={{ fontSize: 12 }}>TTS</span>
          </label>
          <select value={mode} onChange={(e) => setMode(e.target.value)} className="agent-select" style={{ width: 'auto' }}>
            <option value="push">Push-to-Talk</option>
            <option value="continuous">Continuous</option>
          </select>
          <button className="btn btn-secondary btn-sm" onClick={handleNewChat}>New</button>
        </div>
      </div>

      <div className="page-body chat-body">
        {messages.length === 0 && !listening && (
          <div className="empty-state">
            <div className="icon">&#127908;</div>
            <h3>Voice Chat with {agent}</h3>
            <p>Press the microphone button and speak. Your words are transcribed and sent to the AI. Responses are read aloud.</p>
          </div>
        )}

        <div className="chat-messages">
          {messages.map((msg, i) => (
            <div key={i} className={`chat-message ${msg.role}`}>
              <div className="chat-bubble">
                {msg.role === 'user' && <div className="chat-sender">You (voice)</div>}
                {msg.role === 'assistant' && <div className="chat-sender">{agent}</div>}
                {msg.role === 'error' && <div className="chat-sender" style={{ color: 'var(--red)' }}>Error</div>}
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

      <div className="prompt-area voice-controls">
        {/* Volume visualizer */}
        <div className="voice-visualizer" style={{ opacity: listening ? 1 : 0.3 }}>
          {[...Array(12)].map((_, i) => (
            <div
              key={i}
              className="voice-bar"
              style={{
                height: listening ? Math.max(4, (volume / 100) * 32 * (0.5 + 0.5 * Math.sin(i * 0.8 + Date.now() / 200))) : 4,
                background: listening ? 'var(--accent)' : 'var(--text-muted)',
                transition: 'height 0.1s ease',
              }}
            />
          ))}
        </div>

        {/* Transcript preview */}
        {transcript && (
          <div className="voice-transcript">{transcript}</div>
        )}

        {/* Mic button */}
        <button
          className={`voice-mic-btn ${listening ? 'active' : ''} ${speaking ? 'speaking' : ''}`}
          onClick={toggleListening}
          disabled={loading}
          title={listening ? 'Stop listening' : 'Start listening'}
        >
          {listening ? (
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <rect x="6" y="6" width="12" height="12" rx="2" />
            </svg>
          ) : (
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
              <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
              <line x1="12" y1="19" x2="12" y2="23" />
              <line x1="8" y1="23" x2="16" y2="23" />
            </svg>
          )}
        </button>

        {/* Status */}
        <div className="voice-status">
          {speaking ? (piperAvailable ? 'Speaking (Piper)...' : 'Speaking...') : listening ? 'Listening...' : loading ? 'Thinking...' : 'Tap mic to talk'}
        </div>

        {/* Stop TTS button */}
        {speaking && (
          <button
            className="btn btn-secondary btn-sm"
            onClick={() => {
              speechSynthesis?.cancel();
              if (audioRef.current) { audioRef.current.pause(); audioRef.current = null; }
              setSpeaking(false);
            }}
          >
            Stop Speaking
          </button>
        )}

        {/* Engine indicators */}
        <div style={{ display: 'flex', gap: 8, fontSize: 11, color: 'var(--text-muted)' }}>
          <span>TTS: {piperAvailable ? '🟢 Piper' : '🟡 Browser'}</span>
          <span>STT: Web Speech API</span>
        </div>
      </div>
    </>
  );
}

export default VoiceChat;
