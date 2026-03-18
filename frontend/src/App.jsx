import React, { useState, useEffect, useCallback } from 'react';
import Sidebar from './components/Sidebar';
import ArenaView from './components/ArenaView';
import Leaderboard from './components/Leaderboard';
import AgentDetail from './components/AgentDetail';
import SystemStatus from './components/SystemStatus';
import ChatView from './components/ChatView';
import VoiceChat from './components/VoiceChat';
import GovernanceDashboard from './components/GovernanceDashboard';
import ImageGen from './components/ImageGen';
import VideoStudio from './components/VideoStudio';

const API = '/api';

function App() {
  const [view, setView] = useState('arena');
  const [rounds, setRounds] = useState([]);
  const [activeRoundId, setActiveRoundId] = useState(null);
  const [activeRound, setActiveRound] = useState(null);
  const [agents, setAgents] = useState([]);
  const [selectedAgent, setSelectedAgent] = useState(null);
  const [chatConversations, setChatConversations] = useState([]);
  const [activeChatId, setActiveChatId] = useState(null);

  const fetchRounds = useCallback(async () => {
    try {
      const res = await fetch(`${API}/rounds`);
      const data = await res.json();
      if (data.success) setRounds(data.rounds);
    } catch (err) {
      console.error('Failed to fetch rounds:', err);
    }
  }, []);

  const fetchRound = useCallback(async (id) => {
    try {
      const res = await fetch(`${API}/rounds/${id}`);
      const data = await res.json();
      if (data.success) setActiveRound(data.round);
    } catch (err) {
      console.error('Failed to fetch round:', err);
    }
  }, []);

  const fetchAgents = useCallback(async () => {
    try {
      const res = await fetch(`${API}/agents`);
      const data = await res.json();
      if (data.success) setAgents(data.agents);
    } catch (err) {
      console.error('Failed to fetch agents:', err);
    }
  }, []);

  const fetchChatConversations = useCallback(async () => {
    try {
      const res = await fetch(`${API}/chat/conversations`);
      const data = await res.json();
      if (data.success) setChatConversations(data.conversations);
    } catch (err) {
      console.error('Failed to fetch chat conversations:', err);
    }
  }, []);

  useEffect(() => {
    fetchRounds();
    fetchAgents();
    fetchChatConversations();
    const interval = setInterval(() => { fetchRounds(); fetchChatConversations(); }, 10000);
    return () => clearInterval(interval);
  }, [fetchRounds, fetchAgents, fetchChatConversations]);

  useEffect(() => {
    if (activeRoundId) fetchRound(activeRoundId);
  }, [activeRoundId, fetchRound]);

  const handleSelectRound = (id) => {
    setActiveRoundId(id);
    setView('arena');
  };

  const handleNewRound = () => {
    setActiveRoundId(null);
    setActiveRound(null);
    setView('arena');
  };

  const handleRoundCreated = (round) => {
    setActiveRoundId(round.id);
    fetchRounds();
  };

  const handleSelectAgent = (name) => {
    setSelectedAgent(name);
    setView('agent');
  };

  const handleSelectChat = (convId) => {
    setActiveChatId(convId);
    setView('chat');
  };

  const handleNewChat = () => {
    setActiveChatId(null);
    setView('chat');
  };

  const renderView = () => {
    switch (view) {
      case 'arena':
        return (
          <ArenaView
            activeRound={activeRound}
            activeRoundId={activeRoundId}
            onRoundCreated={handleRoundCreated}
            onRefresh={() => activeRoundId && fetchRound(activeRoundId)}
          />
        );
      case 'leaderboard':
        return <Leaderboard onSelectAgent={handleSelectAgent} />;
      case 'agent':
        return <AgentDetail agentName={selectedAgent} />;
      case 'system':
        return <SystemStatus />;
      case 'chat':
        return <ChatView activeChatId={activeChatId} onConversationChange={(id) => { setActiveChatId(id); fetchChatConversations(); }} />;
      case 'voice':
        return <VoiceChat />;
      case 'governance':
        return <GovernanceDashboard />;
      case 'imagegen':
        return <ImageGen />;
      case 'videostudio':
        return <VideoStudio />;
      default:
        return null;
    }
  };

  return (
    <div className="app-layout">
      <Sidebar
        view={view}
        onChangeView={setView}
        rounds={rounds}
        activeRoundId={activeRoundId}
        onSelectRound={handleSelectRound}
        onNewRound={handleNewRound}
        agents={agents}
        onSelectAgent={handleSelectAgent}
        selectedAgent={selectedAgent}
        chatConversations={chatConversations}
        activeChatId={activeChatId}
        onSelectChat={handleSelectChat}
        onNewChat={handleNewChat}
      />
      <div className="main-content">
        {renderView()}
      </div>
    </div>
  );
}

export default App;
