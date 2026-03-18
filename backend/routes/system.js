const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const ollama = require('../services/ollama');
const searchService = require('../services/search');
const { exec } = require('child_process');

// Wallpaper upload config
const wallpaperStorage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, req.app.locals.uploadsDir),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase() || '.jpg';
    cb(null, `wallpaper${ext}`);
  },
});
const wallpaperUpload = multer({
  storage: wallpaperStorage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ok = /^image\/(jpeg|jpg|png|gif|webp|bmp|svg\+xml)$/.test(file.mimetype);
    cb(ok ? null : new Error('Only image files allowed'), ok);
  },
});

router.get('/health', async (req, res) => {
  const axios = require('axios');
  const PISTON_URL = process.env.PISTON_URL || 'http://piston:2000';
  const N8N_URL = process.env.N8N_URL || 'http://n8n:5678';
  const T2V_URL = process.env.T2V_URL || 'http://t2v-processor:5001';

  const check = async (url, timeout = 3000) => {
    try { await axios.get(url, { timeout }); return true; } catch { return false; }
  };

  const [ollamaOk, searxngOk, pistonOk, n8nOk, t2vOk] = await Promise.all([
    ollama.isHealthy(),
    searchService.isHealthy(),
    check(`${PISTON_URL}/api/v2/runtimes`),
    check(`${N8N_URL}/healthz`),
    check(`${T2V_URL}/api/status`),
  ]);

  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    services: {
      api: true,
      ollama: ollamaOk,
      searxng: searxngOk,
      piston: pistonOk,
      n8n: n8nOk,
      video_generator: t2vOk,
    },
  });
});

router.get('/models', async (req, res) => {
  try {
    const models = await ollama.listModels();
    res.json({ success: true, models, defaultModel: ollama.DEFAULT_MODEL });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.post('/models/pull', async (req, res) => {
  const { model } = req.body;
  if (!model) return res.status(400).json({ success: false, error: 'model required' });

  try {
    await ollama.pullModel(model);
    res.json({ success: true, message: `Model ${model} pulled` });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.get('/docker/status', async (req, res) => {
  try {
    const axios = require('axios');
    const resp = await axios.get('http://localhost/containers/json', {
      socketPath: '/var/run/docker.sock',
      timeout: 5000,
    });
    const containers = (resp.data || []).map(c => ({
      name: (c.Names || [])[0]?.replace(/^\//, '') || 'unknown',
      status: c.Status || '',
      ports: (c.Ports || []).map(p => p.PublicPort ? `${p.PublicPort}->${p.PrivatePort}/${p.Type}` : `${p.PrivatePort}/${p.Type}`).join(', '),
    }));
    res.json({ success: true, containers });
  } catch (err) {
    res.json({ success: false, containers: [], error: err.message });
  }
});

// --- Wallpaper ---

// Find existing wallpaper file (any extension)
function findWallpaper(uploadsDir) {
  const exts = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.svg'];
  for (const ext of exts) {
    const fp = path.join(uploadsDir, `wallpaper${ext}`);
    if (fs.existsSync(fp)) return fp;
  }
  return null;
}

// Upload wallpaper
router.post('/settings/wallpaper', wallpaperUpload.single('wallpaper'), (req, res) => {
  if (!req.file) return res.status(400).json({ success: false, error: 'No image uploaded' });
  // Remove any previous wallpaper with different extension
  const uploadsDir = req.app.locals.uploadsDir;
  const exts = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.svg'];
  for (const ext of exts) {
    const fp = path.join(uploadsDir, `wallpaper${ext}`);
    if (fp !== req.file.path && fs.existsSync(fp)) {
      try { fs.unlinkSync(fp); } catch (e) {}
    }
  }
  res.json({ success: true, filename: req.file.filename, size: req.file.size });
});

// Serve wallpaper
router.get('/settings/wallpaper', (req, res) => {
  const fp = findWallpaper(req.app.locals.uploadsDir);
  if (!fp) return res.status(404).json({ success: false, error: 'No wallpaper set' });
  res.sendFile(fp);
});

// Check if wallpaper exists
router.get('/settings/wallpaper/status', (req, res) => {
  const fp = findWallpaper(req.app.locals.uploadsDir);
  res.json({ success: true, hasWallpaper: !!fp });
});

// Delete wallpaper
router.delete('/settings/wallpaper', (req, res) => {
  const fp = findWallpaper(req.app.locals.uploadsDir);
  if (fp) {
    try { fs.unlinkSync(fp); } catch (e) {}
  }
  res.json({ success: true });
});

module.exports = router;
