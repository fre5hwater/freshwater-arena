const logger = require('./logger');

const TELEGRAM_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';
const ALLOWED_CHAT_IDS = (process.env.TELEGRAM_ALLOWED_CHATS || '')
  .split(',').map(s => s.trim()).filter(Boolean);

let bot = null;
let dbRef = null;

// Lazy-load to avoid crash if token not set
function getBot() {
  if (!bot && TELEGRAM_TOKEN) {
    const TelegramBot = require('node-telegram-bot-api');
    bot = new TelegramBot(TELEGRAM_TOKEN, { polling: true });
    setupHandlers();
    logger.info('telegram', 'bot_started', { allowedChats: ALLOWED_CHAT_IDS.length });
  }
  return bot;
}

function isAllowed(chatId) {
  if (ALLOWED_CHAT_IDS.length === 0) return true; // No restriction if empty
  return ALLOWED_CHAT_IDS.includes(String(chatId));
}

function setupHandlers() {
  if (!bot) return;

  // /start — Welcome message
  bot.onText(/\/start/, (msg) => {
    if (!isAllowed(msg.chat.id)) return;
    bot.sendMessage(msg.chat.id,
      `🏊 *Iverson* — Mobile Access\n\n` +
      `Commands:\n` +
      `/chat <message> — Talk to an agent\n` +
      `/arena <prompt> — Trigger a competition round\n` +
      `/imagine <prompt> — Generate an image\n` +
      `/task <complex task> — Spawn subagents\n` +
      `/status — System health\n` +
      `/leaderboard — Agent rankings\n` +
      `/search <query> — Web search\n` +
      `/id — Get your chat ID\n`,
      { parse_mode: 'Markdown' }
    );
  });

  // /id — Show chat ID (for setup)
  bot.onText(/\/id/, (msg) => {
    bot.sendMessage(msg.chat.id, `Your chat ID: \`${msg.chat.id}\``, { parse_mode: 'Markdown' });
  });

  // /chat <message> — Solo chat with default agent
  bot.onText(/\/chat (.+)/, async (msg, match) => {
    if (!isAllowed(msg.chat.id)) return;
    const userMessage = match[1];
    const chatId = msg.chat.id;

    bot.sendChatAction(chatId, 'typing');

    try {
      const axios = require('axios');
      const res = await axios.post('http://localhost:5000/api/chat', {
        message: userMessage,
        agent: 'Ollama',
        useSearch: true,
      }, { timeout: 180000 });

      const reply = res.data.content || 'No response';
      const meta = `_${res.data.model} • ${res.data.tokens || 0} tokens • ${Math.round((res.data.durationMs || 0) / 1000)}s_`;

      // Telegram has 4096 char limit
      const text = reply.length > 3800 ? reply.slice(0, 3800) + '...' : reply;
      bot.sendMessage(chatId, `${text}\n\n${meta}`, { parse_mode: 'Markdown' }).catch(() => {
        // Fallback without markdown if parsing fails
        bot.sendMessage(chatId, `${text}\n\n${meta}`);
      });
    } catch (err) {
      bot.sendMessage(chatId, `Error: ${err.message}`);
      logger.error('telegram', 'chat_error', { error: err.message });
    }
  });

  // /arena <prompt> — Trigger competition round
  bot.onText(/\/arena (.+)/, async (msg, match) => {
    if (!isAllowed(msg.chat.id)) return;
    const prompt = match[1];
    const chatId = msg.chat.id;

    bot.sendMessage(chatId, `⚔️ Starting arena round...\n_${prompt}_`, { parse_mode: 'Markdown' });
    bot.sendChatAction(chatId, 'typing');

    try {
      const axios = require('axios');
      // Create round
      const roundRes = await axios.post('http://localhost:5000/api/rounds', { prompt }, { timeout: 10000 });
      const roundId = roundRes.data.round.id;

      bot.sendMessage(chatId, `Round \`${roundId}\` created. Collecting responses...`, { parse_mode: 'Markdown' });

      // Collect
      const collectRes = await axios.post(`http://localhost:5000/api/rounds/${roundId}/collect`, {}, { timeout: 300000 });

      let summary = `✅ *Responses collected:*\n`;
      for (const r of collectRes.data.results) {
        const status = r.success ? '✓' : '✗';
        summary += `${status} *${r.agent}*: ${r.length || 0} chars, ${r.tokens || 0} tokens\n`;
      }
      summary += `\n_Round ${roundId} awaiting judgment._`;
      bot.sendMessage(chatId, summary, { parse_mode: 'Markdown' }).catch(() => bot.sendMessage(chatId, summary));
    } catch (err) {
      bot.sendMessage(chatId, `Error: ${err.message}`);
      logger.error('telegram', 'arena_error', { error: err.message });
    }
  });

  // /task <complex task> — Spawn subagents
  bot.onText(/\/task (.+)/, async (msg, match) => {
    if (!isAllowed(msg.chat.id)) return;
    const task = match[1];
    const chatId = msg.chat.id;

    bot.sendMessage(chatId, `🔧 Spawning subagents for:\n_${task}_`, { parse_mode: 'Markdown' });
    bot.sendChatAction(chatId, 'typing');

    try {
      const axios = require('axios');
      const res = await axios.post('http://localhost:5000/api/subagent/run', { task }, { timeout: 600000 });
      const d = res.data;

      let reply = `✅ *Task Complete* (${Math.round(d.totalDurationMs / 1000)}s, ${d.totalTokens} tokens)\n\n`;
      reply += `*Subtasks:* ${d.subtasks.length}\n`;
      for (const st of d.subtasks) {
        reply += `• ${st}\n`;
      }
      reply += `\n*Result:*\n${d.finalResult || 'No result'}`;

      const text = reply.length > 3800 ? reply.slice(0, 3800) + '...' : reply;
      bot.sendMessage(chatId, text, { parse_mode: 'Markdown' }).catch(() => bot.sendMessage(chatId, text));
    } catch (err) {
      bot.sendMessage(chatId, `Error: ${err.message}`);
      logger.error('telegram', 'task_error', { error: err.message });
    }
  });

  // /status — System health
  bot.onText(/\/status/, async (msg) => {
    if (!isAllowed(msg.chat.id)) return;
    try {
      const axios = require('axios');
      const [health, pool] = await Promise.all([
        axios.get('http://localhost:5000/api/health', { timeout: 5000 }),
        axios.get('http://localhost:5000/api/webhook/pool', { timeout: 5000 }),
      ]);

      const h = health.data.services;
      let text = `🏊 *FreshWater Arena Status*\n\n`;
      text += `API: ${h.api ? '✅' : '❌'}\n`;
      text += `Ollama: ${h.ollama ? '✅' : '❌'}\n`;
      text += `SearXNG: ${h.searxng ? '✅' : '❌'}\n\n`;
      text += `*Ollama Pool:*\n`;
      for (const s of pool.data.servers) {
        text += `${s.healthy ? '🟢' : '🔴'} ${s.url} (${s.activeRequests} active)\n`;
      }
      bot.sendMessage(msg.chat.id, text, { parse_mode: 'Markdown' });
    } catch (err) {
      bot.sendMessage(msg.chat.id, `Error: ${err.message}`);
    }
  });

  // /leaderboard — Agent rankings
  bot.onText(/\/leaderboard/, async (msg) => {
    if (!isAllowed(msg.chat.id)) return;
    try {
      const axios = require('axios');
      const res = await axios.get('http://localhost:5000/api/rounds/~/leaderboard', { timeout: 5000 });
      let text = `🏆 *Leaderboard*\n\n`;
      for (const a of res.data.leaderboard || []) {
        text += `*${a.agent_name}*: ${a.total_score || 0} pts (${a.wins || 0}W/${a.rounds || 0}R)\n`;
      }
      bot.sendMessage(msg.chat.id, text, { parse_mode: 'Markdown' });
    } catch (err) {
      bot.sendMessage(msg.chat.id, `Error: ${err.message}`);
    }
  });

  // /imagine <prompt> — Generate image via Pollinations
  bot.onText(/\/imagine (.+)/, async (msg, match) => {
    if (!isAllowed(msg.chat.id)) return;
    const prompt = match[1];
    const chatId = msg.chat.id;

    bot.sendMessage(chatId, `🎨 Generating image...\n_${prompt}_`, { parse_mode: 'Markdown' });

    try {
      const axios = require('axios');
      const res = await axios.post('http://localhost:5000/api/tools/image', { prompt }, { timeout: 45000 });
      if (res.data.success && res.data.imageUrl) {
        bot.sendPhoto(chatId, res.data.imageUrl, { caption: prompt });
      } else {
        bot.sendMessage(chatId, `Failed to generate image.`);
      }
    } catch (err) {
      bot.sendMessage(chatId, `Error: ${err.message}`);
      logger.error('telegram', 'imagine_error', { error: err.message });
    }
  });

  // /search <query> — Quick web search
  bot.onText(/\/search (.+)/, async (msg, match) => {
    if (!isAllowed(msg.chat.id)) return;
    const query = match[1];
    try {
      const searchService = require('./search');
      const results = await searchService.search(query, { maxResults: 5 });
      let text = `🔍 *Search: ${query}*\n\n`;
      for (const r of results) {
        text += `• [${r.title}](${r.url})\n${r.content}\n\n`;
      }
      bot.sendMessage(msg.chat.id, text, { parse_mode: 'Markdown', disable_web_page_preview: true })
        .catch(() => bot.sendMessage(msg.chat.id, text.replace(/\[|\]|\(|\)/g, ''), { disable_web_page_preview: true }));
    } catch (err) {
      bot.sendMessage(msg.chat.id, `Error: ${err.message}`);
    }
  });

  // Default: treat plain messages as chat
  bot.on('message', async (msg) => {
    if (msg.text && !msg.text.startsWith('/') && isAllowed(msg.chat.id)) {
      const chatId = msg.chat.id;
      bot.sendChatAction(chatId, 'typing');
      try {
        const axios = require('axios');
        const res = await axios.post('http://localhost:5000/api/chat', {
          message: msg.text, agent: 'Ollama', useSearch: true,
        }, { timeout: 180000 });
        const reply = res.data.content || 'No response';
        const meta = `_${res.data.model} • ${res.data.tokens || 0} tokens_`;
        const text = reply.length > 3800 ? reply.slice(0, 3800) + '...' : reply;
        bot.sendMessage(chatId, `${text}\n\n${meta}`, { parse_mode: 'Markdown' }).catch(() => {
          bot.sendMessage(chatId, `${text}\n\n${meta}`);
        });
      } catch (err) {
        bot.sendMessage(chatId, `Error: ${err.message}`);
      }
    }
  });

  // Handle polling errors gracefully
  bot.on('polling_error', (err) => {
    logger.warn('telegram', 'polling_error', { error: err.message });
  });
}

function start(db) {
  dbRef = db;
  if (!TELEGRAM_TOKEN) {
    logger.info('telegram', 'bot_disabled', { reason: 'No TELEGRAM_BOT_TOKEN set' });
    return null;
  }
  return getBot();
}

function isEnabled() {
  return !!TELEGRAM_TOKEN;
}

module.exports = { start, isEnabled, getBot };
