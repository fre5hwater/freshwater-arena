const express = require('express');
const router = express.Router();
const axios = require('axios');
const logger = require('../services/logger');

// POST /api/tools/image — Generate image via Pollinations.ai (free, no API key)
router.post('/image', async (req, res) => {
  const { prompt, width = 1024, height = 1024, model = 'flux' } = req.body;
  if (!prompt) return res.status(400).json({ success: false, error: 'prompt required' });

  try {
    const encoded = encodeURIComponent(prompt);
    const imageUrl = `https://image.pollinations.ai/prompt/${encoded}?width=${width}&height=${height}&model=${model}&nologo=true`;

    // Verify the URL is accessible (Pollinations generates on first request)
    const check = await axios.head(imageUrl, { timeout: 30000, maxRedirects: 5 });

    logger.info('tools', 'image_generated', { prompt: prompt.slice(0, 100), width, height, model });

    res.json({
      success: true,
      imageUrl,
      prompt,
      width,
      height,
      model,
      contentType: check.headers['content-type'] || 'image/jpeg',
    });
  } catch (err) {
    logger.error('tools', 'image_generation_failed', { prompt: prompt.slice(0, 100), error: err.message });
    // Still return the URL — Pollinations generates lazily, HEAD might time out but GET works
    const encoded = encodeURIComponent(prompt);
    const imageUrl = `https://image.pollinations.ai/prompt/${encoded}?width=${width}&height=${height}&model=${model}&nologo=true`;
    res.json({
      success: true,
      imageUrl,
      prompt,
      width,
      height,
      model,
      note: 'Image may still be generating. Load the URL to trigger generation.',
    });
  }
});

// GET /api/tools/image/models — List available Pollinations models
router.get('/image/models', (req, res) => {
  res.json({
    success: true,
    models: [
      { id: 'flux', name: 'FLUX Schnell', description: 'Fast, high-quality generation' },
      { id: 'flux-pro', name: 'FLUX Pro', description: 'Higher quality, slower' },
      { id: 'flux-realism', name: 'FLUX Realism', description: 'Photorealistic images' },
      { id: 'flux-anime', name: 'FLUX Anime', description: 'Anime-style generation' },
      { id: 'flux-3d', name: 'FLUX 3D', description: '3D-rendered style' },
      { id: 'turbo', name: 'Turbo', description: 'Fastest generation' },
    ],
  });
});

// POST /api/tools/read-url — Fetch and extract content from URL via Jina Reader
router.post('/read-url', async (req, res) => {
  const { url } = req.body;
  if (!url) return res.status(400).json({ success: false, error: 'url required' });

  try {
    const jinaUrl = `https://r.jina.ai/${url}`;
    const response = await axios.get(jinaUrl, {
      timeout: 15000,
      headers: { 'Accept': 'text/plain' },
    });

    const content = typeof response.data === 'string' ? response.data : JSON.stringify(response.data);
    const truncated = content.length > 8000 ? content.slice(0, 8000) + '\n\n[...truncated]' : content;

    logger.info('tools', 'url_read', { url, contentLength: content.length });

    res.json({
      success: true,
      url,
      content: truncated,
      fullLength: content.length,
      truncated: content.length > 8000,
    });
  } catch (err) {
    logger.error('tools', 'url_read_failed', { url, error: err.message });
    res.status(500).json({ success: false, error: `Failed to read URL: ${err.message}` });
  }
});

// --- OCR: Tesseract.js (runs in-process, no separate container) ---
const multer = require('multer');
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

// POST /api/tools/ocr — Extract text from uploaded image
router.post('/ocr', upload.single('image'), async (req, res) => {
  if (!req.file) return res.status(400).json({ success: false, error: 'image file required' });

  try {
    const Tesseract = require('tesseract.js');
    const { data } = await Tesseract.recognize(req.file.buffer, 'eng', {
      logger: () => {},
    });

    logger.info('tools', 'ocr_complete', { size: req.file.size, textLength: data.text.length, confidence: data.confidence });

    res.json({
      success: true,
      text: data.text,
      confidence: data.confidence,
      words: data.words?.length || 0,
    });
  } catch (err) {
    logger.error('tools', 'ocr_failed', { error: err.message });
    res.status(500).json({ success: false, error: `OCR failed: ${err.message}` });
  }
});

// --- Code Execution: Piston sandbox ---
const PISTON_URL = process.env.PISTON_URL || 'http://piston:2000';

const LANG_EXT = { python: '.py', javascript: '.js', js: '.js', py: '.py', node: '.js', typescript: '.ts', bash: '.sh', ruby: '.rb', go: '.go', rust: '.rs', c: '.c', cpp: '.cpp' };

// POST /api/tools/execute — Run code in sandboxed environment
router.post('/execute', async (req, res) => {
  const { language, code, stdin = '', version } = req.body;
  if (!language || !code) return res.status(400).json({ success: false, error: 'language and code required' });

  try {
    // Resolve version from installed runtimes if not specified
    let useVersion = version || '*';
    if (useVersion === '*') {
      try {
        const rt = await axios.get(`${PISTON_URL}/api/v2/runtimes`, { timeout: 5000 });
        const match = rt.data.find(r => r.language === language || (r.aliases || []).includes(language));
        if (match) useVersion = match.version;
      } catch {}
    }

    const ext = LANG_EXT[language] || '';
    const response = await axios.post(`${PISTON_URL}/api/v2/execute`, {
      language,
      version: useVersion,
      files: [{ name: `main${ext}`, content: code }],
      stdin,
      run_timeout: 3000,
      compile_timeout: 3000,
    }, { timeout: 15000 });

    const run = response.data.run || {};
    const compile = response.data.compile || {};

    logger.info('tools', 'code_executed', { language, outputLength: (run.stdout || '').length });

    res.json({
      success: true,
      language: response.data.language,
      version: response.data.version,
      run: {
        stdout: run.stdout || '',
        stderr: run.stderr || '',
        code: run.code,
        signal: run.signal,
      },
      compile: compile.stdout ? {
        stdout: compile.stdout,
        stderr: compile.stderr,
        code: compile.code,
      } : null,
    });
  } catch (err) {
    logger.error('tools', 'execute_failed', { language, error: err.message });
    res.status(500).json({ success: false, error: `Execution failed: ${err.message}` });
  }
});

// GET /api/tools/execute/runtimes — List available Piston runtimes
router.get('/execute/runtimes', async (req, res) => {
  try {
    const response = await axios.get(`${PISTON_URL}/api/v2/runtimes`, { timeout: 5000 });
    res.json({ success: true, runtimes: response.data });
  } catch (err) {
    res.json({ success: false, runtimes: [], error: err.message });
  }
});

// --- Video Generation: proxy to t2v-processor container ---
const T2V_URL = process.env.T2V_URL || 'http://t2v-processor:5001';

// POST /api/tools/video/generate — Start video generation
router.post('/video/generate', async (req, res) => {
  const { prompt, quality = 'balanced' } = req.body;
  if (!prompt) return res.status(400).json({ success: false, error: 'prompt required' });

  try {
    const response = await axios.post(`${T2V_URL}/api/generate`, { prompt, quality }, { timeout: 10000 });
    logger.info('tools', 'video_generate_started', { prompt: prompt.slice(0, 100), quality });
    res.json({ success: true, ...response.data });
  } catch (err) {
    const msg = err.response?.data?.error || err.message;
    logger.error('tools', 'video_generate_failed', { error: msg });
    res.status(500).json({ success: false, error: msg });
  }
});

// GET /api/tools/video/status — Poll generation status
router.get('/video/status', async (req, res) => {
  try {
    const response = await axios.get(`${T2V_URL}/api/status`, { timeout: 5000 });
    res.json({ success: true, ...response.data });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/tools/video/list — List generated videos
router.get('/video/list', async (req, res) => {
  try {
    const response = await axios.get(`${T2V_URL}/api/videos`, { timeout: 5000 });
    res.json({ success: true, ...response.data });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/tools/video/download/:filename — Stream video file
router.get('/video/download/:filename', async (req, res) => {
  try {
    const response = await axios.get(`${T2V_URL}/api/download/${req.params.filename}`, {
      responseType: 'stream',
      timeout: 30000,
    });
    res.set('Content-Type', response.headers['content-type'] || 'video/mp4');
    res.set('Content-Disposition', `inline; filename="${req.params.filename}"`);
    response.data.pipe(res);
  } catch (err) {
    res.status(404).json({ success: false, error: 'Video not found' });
  }
});

// DELETE /api/tools/video/:filename — Delete a video
router.delete('/video/:filename', async (req, res) => {
  try {
    const response = await axios.delete(`${T2V_URL}/api/delete/${req.params.filename}`, { timeout: 5000 });
    res.json({ success: true, ...response.data });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/tools/health — Combined health check for all tool services
router.get('/health', async (req, res) => {
  let pistonOk = false;
  try {
    await axios.get(`${PISTON_URL}/api/v2/runtimes`, { timeout: 3000 });
    pistonOk = true;
  } catch {}

  let t2vOk = false;
  try {
    await axios.get(`${T2V_URL}/api/status`, { timeout: 3000 });
    t2vOk = true;
  } catch {}

  res.json({
    success: true,
    services: {
      pollinations: true,
      jina_reader: true,
      ocr: true,
      code_sandbox: pistonOk,
      video_generator: t2vOk,
    },
  });
});

module.exports = router;
