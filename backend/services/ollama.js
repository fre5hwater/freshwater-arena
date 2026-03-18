const axios = require('axios');
const logger = require('./logger');

// --- Multi-server Ollama pool ---
const PRIMARY_URL = process.env.OLLAMA_URL || 'http://localhost:11434';
const DEFAULT_MODEL = process.env.DEFAULT_MODEL || 'tinyllama:latest';
const MAX_RETRIES = parseInt(process.env.LLM_MAX_RETRIES) || 3;
const BASE_BACKOFF_MS = 1000;

// Parse comma-separated list of Ollama endpoints
const OLLAMA_URLS = (process.env.OLLAMA_URLS || PRIMARY_URL)
  .split(',')
  .map(u => u.trim())
  .filter(Boolean);

// Server pool state: tracks health + active requests per endpoint
const serverPool = OLLAMA_URLS.map(url => ({
  url,
  healthy: true,
  activeRequests: 0,
  lastCheck: 0,
  consecutiveFailures: 0,
  loadedModel: null, // Track which model is currently loaded to avoid swap thrashing
}));

async function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

// Pick the best server: prefer model affinity, then healthy + least loaded
function pickServer(agentIndex = 0, requestedModel = null) {
  const healthy = serverPool.filter(s => s.healthy);
  if (healthy.length === 0) {
    // All unhealthy — reset and try anyway
    serverPool.forEach(s => { s.healthy = true; s.consecutiveFailures = 0; });
    return serverPool[agentIndex % serverPool.length];
  }

  // Model affinity: prefer a server that already has the requested model loaded
  if (requestedModel) {
    const affinityServers = healthy.filter(s => s.loadedModel === requestedModel);
    if (affinityServers.length > 0) {
      return affinityServers.reduce((a, b) => a.activeRequests <= b.activeRequests ? a : b);
    }
    // No server has this model — pick one that has NO model loaded yet
    const emptyServers = healthy.filter(s => s.loadedModel === null);
    if (emptyServers.length > 0) {
      return emptyServers[0];
    }
  }

  // Fallback: dedicate a server per agent index when possible
  if (agentIndex < healthy.length) {
    return healthy[agentIndex];
  }
  // Otherwise pick least loaded
  return healthy.reduce((a, b) => a.activeRequests <= b.activeRequests ? a : b);
}

// Mark server result
function markSuccess(server) {
  server.activeRequests = Math.max(0, server.activeRequests - 1);
  server.consecutiveFailures = 0;
  server.healthy = true;
}

function markFailure(server) {
  server.activeRequests = Math.max(0, server.activeRequests - 1);
  server.consecutiveFailures++;
  if (server.consecutiveFailures >= 3) {
    server.healthy = false;
    logger.warn('llm', 'server_marked_unhealthy', { url: server.url, failures: server.consecutiveFailures });
  }
}

async function generate(prompt, options = {}) {
  const {
    model = DEFAULT_MODEL,
    temperature = 0.7,
    maxTokens = 1024,
    timeout = 120000,
    systemPrompt = null,
    retries = MAX_RETRIES,
    agent = null,
    agentIndex = 0,
  } = options;

  let lastError = null;

  for (let attempt = 1; attempt <= retries; attempt++) {
    const server = pickServer(agentIndex + (attempt - 1), model);
    server.activeRequests++;

    try {
      const startMs = Date.now();

      const payload = {
        model,
        prompt,
        stream: false,
        temperature,
        num_predict: maxTokens,
      };
      if (systemPrompt) payload.system = systemPrompt;

      const response = await axios.post(`${server.url}/api/generate`, payload, { timeout });

      const durationMs = Date.now() - startMs;
      const d = response.data;

      markSuccess(server);
      server.loadedModel = model; // Track model affinity

      const result = {
        text: d.response,
        model: d.model,
        server: server.url,
        totalDuration: d.total_duration,
        evalCount: d.eval_count || 0,
        promptEvalCount: d.prompt_eval_count || 0,
        evalDuration: d.eval_duration || 0,
        promptEvalDuration: d.prompt_eval_duration || 0,
        durationMs,
        attempt,
      };

      logger.llm('generate_complete', {
        agent,
        model: d.model,
        server: server.url,
        promptTokens: result.promptEvalCount,
        completionTokens: result.evalCount,
        totalTokens: result.promptEvalCount + result.evalCount,
        durationMs,
        attempt,
      });

      return result;
    } catch (err) {
      markFailure(server);
      lastError = err;
      const isTimeout = err.code === 'ECONNABORTED' || err.message?.includes('timeout');
      const isRetryable = isTimeout || err.response?.status >= 500 || err.code === 'ECONNREFUSED';

      if (!isRetryable || attempt >= retries) {
        logger.error('llm', 'generate_failed', {
          agent,
          model,
          server: server.url,
          error: err.message,
          attempt,
          retries,
          isTimeout,
        });
        throw lastError;
      }

      const backoff = BASE_BACKOFF_MS * Math.pow(2, attempt - 1);
      logger.warn('llm', `retry_${attempt}/${retries}`, {
        agent,
        model,
        server: server.url,
        nextServer: pickServer(agentIndex + attempt).url,
        error: err.message,
        backoffMs: backoff,
      });
      await sleep(backoff);
    }
  }

  throw lastError;
}

async function generateStream(prompt, options = {}) {
  const {
    model = DEFAULT_MODEL,
    temperature = 0.7,
    maxTokens = 1024,
    systemPrompt = null,
    agentIndex = 0,
  } = options;

  const server = pickServer(agentIndex, model);

  const payload = {
    model,
    prompt,
    stream: true,
    temperature,
    num_predict: maxTokens,
  };
  if (systemPrompt) payload.system = systemPrompt;

  const response = await axios.post(`${server.url}/api/generate`, payload, {
    responseType: 'stream',
    timeout: 120000,
  });

  return response.data;
}

async function listModels() {
  const server = pickServer(0);
  const response = await axios.get(`${server.url}/api/tags`, { timeout: 5000 });
  return (response.data.models || []).map(m => ({
    name: m.name,
    size: m.size,
    digest: m.digest,
    modifiedAt: m.modified_at,
  }));
}

async function pullModel(modelName) {
  // Pull on ALL healthy servers so every instance has the model
  const results = [];
  for (const server of serverPool) {
    try {
      logger.info('llm', 'pulling_model', { model: modelName, server: server.url });
      const response = await axios.post(`${server.url}/api/pull`, {
        name: modelName,
        stream: false,
      }, { timeout: 600000 });
      results.push({ server: server.url, status: 'ok' });
      server.healthy = true;
      server.consecutiveFailures = 0;
    } catch (err) {
      logger.warn('llm', 'pull_failed', { model: modelName, server: server.url, error: err.message });
      results.push({ server: server.url, status: 'failed', error: err.message });
    }
  }
  return results;
}

async function isHealthy() {
  const checks = await Promise.all(
    serverPool.map(async (server) => {
      try {
        await axios.get(`${server.url}/api/tags`, { timeout: 3000 });
        server.healthy = true;
        server.consecutiveFailures = 0;
        return true;
      } catch {
        server.healthy = false;
        return false;
      }
    })
  );
  return checks.some(Boolean); // Healthy if ANY server is up
}

async function hasModel(modelName) {
  try {
    const models = await listModels();
    return models.some(m => m.name === modelName || m.name.startsWith(modelName.split(':')[0]));
  } catch {
    return false;
  }
}

async function ensureModel(modelName) {
  // Check each server individually and pull where missing
  for (const server of serverPool) {
    try {
      const resp = await axios.get(`${server.url}/api/tags`, { timeout: 5000 });
      const models = resp.data.models || [];
      const found = models.some(m => m.name === modelName || m.name.startsWith(modelName.split(':')[0]));
      if (!found) {
        logger.info('llm', `pulling_model_on_server`, { model: modelName, server: server.url });
        await axios.post(`${server.url}/api/pull`, { name: modelName, stream: false }, { timeout: 600000 });
        logger.info('llm', `model_pulled`, { model: modelName, server: server.url });
      }
      server.healthy = true;
      server.consecutiveFailures = 0;
    } catch (err) {
      logger.warn('llm', `ensure_model_failed`, { model: modelName, server: server.url, error: err.message });
    }
  }
  return true;
}

// --- /api/chat endpoint (message arrays, tool calling, structured output) ---

async function chatCompletion(messages, options = {}) {
  const {
    model = DEFAULT_MODEL,
    temperature = 0.7,
    maxTokens = 1024,
    timeout = 120000,
    retries = MAX_RETRIES,
    agent = null,
    agentIndex = 0,
    tools = null,
    format = null,
  } = options;

  let lastError = null;

  for (let attempt = 1; attempt <= retries; attempt++) {
    const server = pickServer(agentIndex + (attempt - 1), model);
    server.activeRequests++;

    try {
      const startMs = Date.now();

      const payload = {
        model,
        messages,
        stream: false,
        options: { temperature, num_predict: maxTokens },
      };
      if (tools && tools.length > 0) payload.tools = tools;
      if (format) payload.format = format;

      const response = await axios.post(`${server.url}/api/chat`, payload, { timeout });

      const durationMs = Date.now() - startMs;
      const d = response.data;

      markSuccess(server);
      server.loadedModel = model;

      const msg = d.message || {};
      const result = {
        text: msg.content || '',
        toolCalls: msg.tool_calls || null,
        role: msg.role || 'assistant',
        model: d.model,
        server: server.url,
        totalDuration: d.total_duration,
        evalCount: d.eval_count || 0,
        promptEvalCount: d.prompt_eval_count || 0,
        evalDuration: d.eval_duration || 0,
        promptEvalDuration: d.prompt_eval_duration || 0,
        durationMs,
        attempt,
      };

      logger.llm('chat_complete', {
        agent,
        model: d.model,
        server: server.url,
        promptTokens: result.promptEvalCount,
        completionTokens: result.evalCount,
        totalTokens: result.promptEvalCount + result.evalCount,
        hasToolCalls: !!(msg.tool_calls && msg.tool_calls.length > 0),
        durationMs,
        attempt,
      });

      return result;
    } catch (err) {
      markFailure(server);
      lastError = err;
      const isTimeout = err.code === 'ECONNABORTED' || err.message?.includes('timeout');
      const isRetryable = isTimeout || err.response?.status >= 500 || err.code === 'ECONNREFUSED';

      if (!isRetryable || attempt >= retries) {
        logger.error('llm', 'chat_failed', {
          agent,
          model,
          server: server.url,
          error: err.message,
          attempt,
          retries,
          isTimeout,
        });
        throw lastError;
      }

      const backoff = BASE_BACKOFF_MS * Math.pow(2, attempt - 1);
      logger.warn('llm', `chat_retry_${attempt}/${retries}`, {
        agent, model, server: server.url, error: err.message, backoffMs: backoff,
      });
      await sleep(backoff);
    }
  }

  throw lastError;
}

// --- /api/embed endpoint (vector embeddings for semantic memory) ---

async function embed(input, options = {}) {
  const {
    model = 'nomic-embed-text',
    timeout = 30000,
  } = options;

  // Route embed to the LAST server to avoid evicting the chat model from the primary
  const embedServerIdx = serverPool.length - 1;
  const server = pickServer(embedServerIdx, model);
  server.activeRequests++;

  try {
    const payload = { model, input };
    const response = await axios.post(`${server.url}/api/embed`, payload, { timeout });
    markSuccess(server);

    return {
      embeddings: response.data.embeddings || [],
      model: response.data.model,
    };
  } catch (err) {
    markFailure(server);
    logger.error('llm', 'embed_failed', { model, error: err.message });
    throw err;
  }
}

// Expose pool status for monitoring
function getPoolStatus() {
  return serverPool.map(s => ({
    url: s.url,
    healthy: s.healthy,
    activeRequests: s.activeRequests,
    consecutiveFailures: s.consecutiveFailures,
    loadedModel: s.loadedModel,
  }));
}

module.exports = {
  generate,
  chatCompletion,
  embed,
  generateStream,
  listModels,
  pullModel,
  isHealthy,
  hasModel,
  ensureModel,
  getPoolStatus,
  OLLAMA_URL: PRIMARY_URL,
  DEFAULT_MODEL,
};
