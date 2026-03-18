const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const ollama = require('../services/ollama');
const search = require('../services/search');
const AgentMemory = require('../services/agentMemory');
const logger = require('../services/logger');
const { setHumanBusy } = require('../services/autonomous');
const Governance = require('../services/governance');
const { TOOL_DEFINITIONS, executeTool } = require('../services/toolRunner');

const MAX_TOOL_ROUNDS = 3; // Max iterations of tool calling before forcing a text response

// File upload config (reuse arena uploads dir)
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, req.app.locals.uploadsDir),
  filename: (req, file, cb) => cb(null, `chat-${Date.now()}-${file.originalname}`),
});
const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 }, // 5MB limit for chat
  fileFilter: (req, file, cb) => {
    const allowed = ['.txt', '.md', '.csv', '.json', '.js', '.py', '.html', '.css', '.xml', '.yaml', '.yml', '.log', '.env', '.sh', '.bat', '.sql', '.ts', '.jsx', '.tsx'];
    const ext = path.extname(file.originalname).toLowerCase();
    if (allowed.includes(ext)) {
      cb(null, true);
    } else {
      cb(new Error(`File type ${ext} not supported. Supported: ${allowed.join(', ')}`));
    }
  },
});

// Read uploaded file content for prompt injection
function readFileContent(filePath, maxChars = 4000) {
  try {
    const content = fs.readFileSync(filePath, 'utf-8');
    if (content.length > maxChars) {
      return content.slice(0, maxChars) + `\n... [truncated, ${content.length} chars total]`;
    }
    return content;
  } catch {
    return null;
  }
}

const MAX_HISTORY = 20;

// Helper: get or create a DB-backed conversation
function getOrCreateConversation(db, convId, agent, title) {
  const existing = db.prepare(`SELECT * FROM chat_conversations WHERE id = ?`).get(convId);
  if (existing) return existing;
  db.prepare(`INSERT INTO chat_conversations (id, agent_name, title) VALUES (?, ?, ?)`)
    .run(convId, agent, title || 'New Chat');
  return db.prepare(`SELECT * FROM chat_conversations WHERE id = ?`).get(convId);
}

// Helper: save a message to DB
function saveMessage(db, convId, role, content, extra = {}) {
  db.prepare(`
    INSERT INTO chat_messages (conversation_id, role, content, model, tokens, duration_ms, file_name)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(convId, role, content, extra.model || null, extra.tokens || null, extra.durationMs || null, extra.fileName || null);
  db.prepare(`UPDATE chat_conversations SET message_count = message_count + 1, updated_at = datetime('now') WHERE id = ?`).run(convId);
}

// Helper: load recent history from DB
function loadHistory(db, convId, limit = MAX_HISTORY * 2) {
  return db.prepare(`SELECT role, content FROM chat_messages WHERE conversation_id = ? ORDER BY id DESC LIMIT ?`)
    .all(convId, limit).reverse();
}

// POST /api/chat — Solo chat with a specific agent
// Body: { message, agent?, conversationId?, useSearch?, temperature?, maxTokens? }
// Also accepts multipart/form-data with 'file' field for file uploads
router.post('/', upload.single('file'), async (req, res) => {
  const db = req.app.locals.db;
  const memory = new AgentMemory(db);
  const {
    message,
    messages,
    agent = 'Ollama',
    conversationId = null,
    useSearch = false,
    useTools = false,
    temperature,
    max_tokens,
    maxTokens,
  } = req.body;

  // Support both { message } and { messages } formats
  const userMessage = message || (messages && messages.length > 0
    ? messages[messages.length - 1].content
    : null);

  if (!userMessage) {
    return res.status(400).json({ success: false, error: 'message or messages array required' });
  }

  // Governance check
  const gov = new Governance(db);
  const check = gov.checkAgent(agent);
  if (!check.allowed) {
    return res.status(403).json({ success: false, error: `Agent ${agent}: ${check.reason}` });
  }

  setHumanBusy(true);
  try {
    // Get or create conversation (DB-backed)
    const convId = conversationId || `conv_${Date.now().toString(36)}`;
    const title = userMessage.slice(0, 80);
    getOrCreateConversation(db, convId, agent, title);

    // Save user message to DB
    saveMessage(db, convId, 'user', userMessage, { fileName: req.file?.originalname || null });

    // Load recent history from DB
    const history = loadHistory(db, convId);

    // Load agent config
    const agentConfig = db.prepare(`SELECT * FROM agent_config WHERE agent_name = ?`).get(agent) || {
      model: ollama.DEFAULT_MODEL, temperature: 0.7, max_tokens: 1024, system_prompt: null,
    };

    // Build system prompt with agent memory
    let systemPrompt = agentConfig.system_prompt || `You are ${agent}, a helpful AI assistant.\nRules: Never repeat the question. Start with a **bold title**. Use **bold labels** and - bullet points for lists. Keep paragraphs short. End with a brief summary or next step.`;

    const learnings = memory.getRecentLearningsSync(agent, 3);
    if (learnings.length > 0) {
      systemPrompt += `\n\nYour accumulated knowledge:\n${learnings.map((l, i) => `${i + 1}. ${l}`).join('\n')}`;
    }

    // File context injection
    if (req.file) {
      const fileContent = readFileContent(req.file.path);
      if (fileContent) {
        const fileName = req.file.originalname;
        systemPrompt += `\n\nThe user uploaded a file (${fileName}). Here is its content:\n\`\`\`\n${fileContent}\n\`\`\``;
        logger.info('chat', 'file_attached', { agent, fileName, size: req.file.size });
      }
    }

    // Optional web search for context
    if (useSearch) {
      try {
        const query = search.buildSearchQuery(userMessage);
        const results = await search.search(query, { agent, maxResults: 2 });
        const ctx = await search.formatSearchContext(results);
        if (ctx) systemPrompt += ctx;
      } catch (err) {
        logger.warn('chat', 'search_skipped', { agent, error: err.message });
      }
    }

    // Build message array for /api/chat
    const chatMessages = [{ role: 'system', content: systemPrompt }];

    // Add conversation history (excluding the latest user message we just saved)
    const prior = history.slice(-MAX_HISTORY, -1);
    for (const m of prior) {
      chatMessages.push({ role: m.role === 'user' ? 'user' : 'assistant', content: m.content });
    }

    // Add current user message
    chatMessages.push({ role: 'user', content: userMessage });

    // --- Agent Tool Loop ---
    // Send with tool definitions. If model returns tool_calls, execute them,
    // feed results back, repeat. Max MAX_TOOL_ROUNDS iterations.
    const chatOpts = {
      model: agentConfig.model,
      temperature: temperature || agentConfig.temperature || 0.7,
      maxTokens: maxTokens || max_tokens || agentConfig.max_tokens || 512,
      timeout: 60000,
      agent,
      agentIndex: 0,
      tools: useTools ? TOOL_DEFINITIONS : null,
    };

    let result;
    let totalTokens = 0;
    let totalDurationMs = 0;
    const toolsUsed = [];

    for (let round = 0; round < MAX_TOOL_ROUNDS + 1; round++) {
      // On final forced round, omit tools so model must produce text
      const opts = round < MAX_TOOL_ROUNDS ? chatOpts : { ...chatOpts, tools: null };
      result = await ollama.chatCompletion(chatMessages, opts);

      totalTokens += (result.promptEvalCount || 0) + (result.evalCount || 0);
      totalDurationMs += result.durationMs || 0;

      // If no tool calls, we have our final answer
      if (!result.toolCalls || result.toolCalls.length === 0) {
        break;
      }

      // Append the assistant's tool-call message to conversation
      chatMessages.push({
        role: 'assistant',
        content: result.text || '',
        tool_calls: result.toolCalls,
      });

      // Execute each tool call and add results
      for (const tc of result.toolCalls) {
        const fn = tc.function || {};
        const toolName = fn.name;
        const toolArgs = fn.arguments || {};

        logger.info('chat', 'tool_call', { agent, tool: toolName, args: JSON.stringify(toolArgs).slice(0, 150), round });

        const toolResult = await executeTool(toolName, toolArgs);
        const toolContent = toolResult.result || toolResult.error || 'No result';
        toolsUsed.push(toolName);

        chatMessages.push({
          role: 'tool',
          content: typeof toolContent === 'string' ? toolContent : JSON.stringify(toolContent),
        });
      }
    }

    // Build final response content — include image URLs inline if generate_image was used
    let finalContent = result.text || '';

    // Save assistant response to DB
    saveMessage(db, convId, 'assistant', finalContent, {
      model: result.model,
      tokens: totalTokens,
      durationMs: totalDurationMs,
    });

    // Log to agent memory
    memory.addToSession(agent, `Chat: "${userMessage.slice(0, 80)}" → responded (${totalTokens} tokens${toolsUsed.length ? ', tools: ' + toolsUsed.join(',') : ''})`);

    logger.info('chat', 'solo_response', {
      agent,
      model: result.model,
      conversationId: convId,
      tokens: totalTokens,
      durationMs: totalDurationMs,
      toolsUsed,
    });

    res.json({
      success: true,
      conversationId: convId,
      agent,
      content: finalContent,
      model: result.model,
      tokens: totalTokens,
      durationMs: totalDurationMs,
      toolsUsed: toolsUsed.length > 0 ? toolsUsed : undefined,
      choices: [{ message: { role: 'assistant', content: finalContent }, finish_reason: 'stop' }],
    });
  } catch (error) {
    logger.error('chat', 'solo_error', { agent, error: error.message });
    res.status(500).json({ success: false, error: error.message });
  } finally {
    setHumanBusy(false);
  }
});

// POST /api/chat/stream — Streaming solo chat
router.post('/stream', async (req, res) => {
  const { message, agent = 'Ollama', model, temperature } = req.body;
  if (!message) return res.status(400).json({ success: false, error: 'message required' });

  const db = req.app.locals.db;
  const agentConfig = db.prepare(`SELECT * FROM agent_config WHERE agent_name = ?`).get(agent) || {};
  const systemPrompt = agentConfig.system_prompt || `You are ${agent}, a helpful AI assistant.`;

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  try {
    const stream = await ollama.generateStream(message, {
      model: model || agentConfig.model,
      temperature: temperature || agentConfig.temperature,
      systemPrompt,
    });

    stream.on('data', (chunk) => {
      try {
        const lines = chunk.toString().split('\n').filter(l => l);
        for (const line of lines) {
          const data = JSON.parse(line);
          if (data.response) {
            res.write(`data: ${JSON.stringify({ token: data.response })}\n\n`);
          }
          if (data.done) {
            res.write('data: [DONE]\n\n');
          }
        }
      } catch { /* skip parse errors on partial chunks */ }
    });

    stream.on('end', () => res.end());
    stream.on('error', (error) => {
      res.write(`data: ${JSON.stringify({ error: error.message })}\n\n`);
      res.end();
    });
  } catch (error) {
    res.write(`data: ${JSON.stringify({ error: error.message })}\n\n`);
    res.end();
  }
});

// GET /api/chat/conversations — List all conversations from DB
router.get('/conversations', (req, res) => {
  const db = req.app.locals.db;
  const limit = parseInt(req.query.limit) || 50;
  const convs = db.prepare(`
    SELECT c.*, 
      (SELECT content FROM chat_messages WHERE conversation_id = c.id ORDER BY id DESC LIMIT 1) as last_message,
      (SELECT role FROM chat_messages WHERE conversation_id = c.id ORDER BY id DESC LIMIT 1) as last_role
    FROM chat_conversations c
    ORDER BY c.updated_at DESC
    LIMIT ?
  `).all(limit);
  res.json({ success: true, conversations: convs });
});

// GET /api/chat/conversations/:id — Get messages for a specific conversation
router.get('/conversations/:id', (req, res) => {
  const db = req.app.locals.db;
  const conv = db.prepare(`SELECT * FROM chat_conversations WHERE id = ?`).get(req.params.id);
  if (!conv) return res.status(404).json({ success: false, error: 'Conversation not found' });
  const messages = db.prepare(`SELECT * FROM chat_messages WHERE conversation_id = ? ORDER BY id ASC`).all(req.params.id);
  res.json({ success: true, conversation: conv, messages });
});

// DELETE /api/chat/conversations/:id — Delete a conversation
router.delete('/conversations/:id', (req, res) => {
  const db = req.app.locals.db;
  db.prepare(`DELETE FROM chat_messages WHERE conversation_id = ?`).run(req.params.id);
  db.prepare(`DELETE FROM chat_conversations WHERE id = ?`).run(req.params.id);
  res.json({ success: true });
});

module.exports = router;
