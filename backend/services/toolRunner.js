const axios = require('axios');
const logger = require('./logger');
const search = require('./search');

const PISTON_URL = process.env.PISTON_URL || 'http://piston:2000';
const PIPER_URL = process.env.PIPER_URL || 'http://piper:5100';
const T2V_URL = process.env.T2V_URL || 'http://t2v-processor:5001';

// --- Tool definitions (Ollama tool-calling format) ---

const TOOL_DEFINITIONS = [
  {
    type: 'function',
    function: {
      name: 'web_search',
      description: 'Search the web for current information, facts, news, or any topic. Use this when you need up-to-date information or are unsure about something.',
      parameters: {
        type: 'object',
        required: ['query'],
        properties: {
          query: { type: 'string', description: 'The search query' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_code',
      description: 'Execute code in a sandboxed environment. Use this for calculations, data processing, algorithms, or verifying logic. Supports python and javascript. IMPORTANT: Use print() in Python or console.log() in JavaScript to see output.',
      parameters: {
        type: 'object',
        required: ['language', 'code'],
        properties: {
          language: { type: 'string', description: 'Programming language: python or javascript' },
          code: { type: 'string', description: 'The code to execute' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_url',
      description: 'Fetch and read the content of a web page URL. Use this when you need to read a specific article, documentation, or web page.',
      parameters: {
        type: 'object',
        required: ['url'],
        properties: {
          url: { type: 'string', description: 'The URL to read' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'generate_image',
      description: 'Generate an image from a text description. Use this when the user asks you to create, draw, or generate an image.',
      parameters: {
        type: 'object',
        required: ['prompt'],
        properties: {
          prompt: { type: 'string', description: 'Detailed description of the image to generate' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'generate_video',
      description: 'Generate a short video from a text description using AI. Use this when the user asks you to create or generate a video. Quality options: draft (3s), balanced (5s), high (8s).',
      parameters: {
        type: 'object',
        required: ['prompt'],
        properties: {
          prompt: { type: 'string', description: 'Detailed description of the video to generate' },
          quality: { type: 'string', description: 'Video quality: draft, balanced, or high', enum: ['draft', 'balanced', 'high'] },
        },
      },
    },
  },
];

// --- Tool executors ---

async function executeWebSearch(args) {
  const query = args.query;
  if (!query) return { error: 'query is required' };

  try {
    const results = await search.search(query, { maxResults: 3, agent: 'tool' });
    const ctx = await search.formatSearchContext(results);
    return { result: ctx || 'No results found.' };
  } catch (err) {
    return { error: `Search failed: ${err.message}` };
  }
}

async function executeRunCode(args) {
  const language = args.language || args.language_code || args.lang || 'python';
  const code = args.code || args.source;
  if (!code) return { error: 'code is required' };

  try {
    // Resolve runtime version
    let version = '*';
    try {
      const rt = await axios.get(`${PISTON_URL}/api/v2/runtimes`, { timeout: 5000 });
      const match = rt.data.find(r => r.language === language || (r.aliases || []).includes(language));
      if (match) version = match.version;
    } catch { /* use wildcard */ }

    const LANG_EXT = { python: '.py', javascript: '.js', js: '.js', py: '.py' };
    const ext = LANG_EXT[language] || '';

    const response = await axios.post(`${PISTON_URL}/api/v2/execute`, {
      language,
      version,
      files: [{ name: `main${ext}`, content: code }],
      run_timeout: 3000,
    }, { timeout: 15000 });

    const run = response.data.run || {};
    const output = (run.stdout || '').trim();
    const stderr = (run.stderr || '').trim();

    if (stderr && !output) {
      return { result: `Error:\n${stderr}` };
    }
    if (!output && !stderr) return { result: '(code ran successfully with exit code 0 but produced no output — did you forget to print the result?)' };
    return { result: output || `Error: ${stderr}` };
  } catch (err) {
    return { error: `Code execution failed: ${err.message}` };
  }
}

async function executeReadUrl(args) {
  const { url } = args;
  if (!url) return { error: 'url is required' };

  try {
    const jinaUrl = `https://r.jina.ai/${url}`;
    const response = await axios.get(jinaUrl, {
      timeout: 10000,
      headers: { 'Accept': 'text/plain' },
    });

    const content = typeof response.data === 'string' ? response.data : JSON.stringify(response.data);
    return { result: content.slice(0, 3000) };
  } catch (err) {
    return { error: `Failed to read URL: ${err.message}` };
  }
}

async function executeGenerateImage(args) {
  const { prompt } = args;
  if (!prompt) return { error: 'prompt is required' };

  const encoded = encodeURIComponent(prompt);
  const imageUrl = `https://image.pollinations.ai/prompt/${encoded}?width=1024&height=1024&model=flux&nologo=true`;

  // Trigger generation
  try {
    await axios.head(imageUrl, { timeout: 20000, maxRedirects: 5 });
  } catch { /* Pollinations generates lazily, HEAD may time out but URL still works */ }

  return { result: `Image generated: ${imageUrl}` };
}

async function executeGenerateVideo(args) {
  const { prompt, quality = 'balanced' } = args;
  if (!prompt) return { error: 'prompt is required' };

  try {
    const response = await axios.post(`${T2V_URL}/api/generate`, { prompt, quality }, { timeout: 10000 });
    if (response.data.status === 'generating') {
      return { result: `Video generation started. Prompt: "${prompt}" (${quality} quality). Check the Video Studio tab for progress and results.` };
    }
    return { result: response.data.error || 'Video generation queued.' };
  } catch (err) {
    const msg = err.response?.data?.error || err.message;
    return { error: `Video generation failed: ${msg}` };
  }
}

// --- Executor dispatch ---

const EXECUTORS = {
  web_search: executeWebSearch,
  run_code: executeRunCode,
  read_url: executeReadUrl,
  generate_image: executeGenerateImage,
  generate_video: executeGenerateVideo,
};

async function executeTool(toolName, args) {
  const executor = EXECUTORS[toolName];
  if (!executor) {
    return { error: `Unknown tool: ${toolName}` };
  }

  const startMs = Date.now();
  try {
    const result = await executor(args);
    const durationMs = Date.now() - startMs;
    logger.info('tools', 'agent_tool_call', { tool: toolName, args: JSON.stringify(args).slice(0, 200), durationMs, success: !result.error });
    return result;
  } catch (err) {
    logger.error('tools', 'agent_tool_error', { tool: toolName, error: err.message });
    return { error: err.message };
  }
}

module.exports = {
  TOOL_DEFINITIONS,
  executeTool,
};
