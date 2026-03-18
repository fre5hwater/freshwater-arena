const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const Competition = require('../services/competition');
const { setHumanBusy } = require('../services/autonomous');

// File upload config
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, req.app.locals.uploadsDir),
  filename: (req, file, cb) => cb(null, `${Date.now()}-${file.originalname}`),
});
const upload = multer({ storage, limits: { fileSize: 10 * 1024 * 1024 } });

function getCompetition(req) {
  return new Competition(req.app.locals.db);
}

// Create a new round
router.post('/', upload.single('file'), (req, res) => {
  try {
    const { prompt } = req.body;
    if (!prompt) return res.status(400).json({ success: false, error: 'prompt required' });

    const filePath = req.file ? req.file.path : null;
    const comp = getCompetition(req);
    const round = comp.createRound(prompt, filePath);

    res.json({ success: true, round });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// List rounds
router.get('/', (req, res) => {
  try {
    const limit = parseInt(req.query.limit) || 50;
    const comp = getCompetition(req);
    const rounds = comp.listRounds(limit);
    res.json({ success: true, rounds });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Get round detail
router.get('/:id', (req, res) => {
  try {
    const comp = getCompetition(req);
    const round = comp.getRound(req.params.id);
    if (!round) return res.status(404).json({ success: false, error: 'Round not found' });
    res.json({ success: true, round });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Collect agent responses
router.post('/:id/collect', async (req, res) => {
  setHumanBusy(true);
  try {
    const comp = getCompetition(req);
    const results = await comp.collectResponses(req.params.id);
    res.json({ success: true, results });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  } finally {
    setHumanBusy(false);
  }
});

// Submit judgment
router.post('/:id/judge', (req, res) => {
  try {
    const { winner, runner_up, last_place, explanation } = req.body;
    if (!winner || !runner_up || !last_place) {
      return res.status(400).json({ success: false, error: 'winner, runner_up, and last_place required' });
    }

    const comp = getCompetition(req);
    const result = comp.submitJudgment(req.params.id, winner, runner_up, last_place, explanation);
    res.json({ success: true, ...result });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Collect reflections
router.post('/:id/reflect', async (req, res) => {
  setHumanBusy(true);
  try {
    const comp = getCompetition(req);
    const results = await comp.collectReflections(req.params.id);
    res.json({ success: true, results });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  } finally {
    setHumanBusy(false);
  }
});

// Get reflections for a round
router.get('/:id/reflections', (req, res) => {
  try {
    const db = req.app.locals.db;
    const reflections = db.prepare(`SELECT * FROM reflections WHERE round_id = ?`).all(req.params.id);
    res.json({ success: true, reflections });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Leaderboard (with Elo ratings)
router.get('/~/leaderboard', (req, res) => {
  try {
    const comp = getCompetition(req);
    const leaderboard = comp.getLeaderboard();
    const db = req.app.locals.db;

    // Merge Elo ratings into leaderboard
    let eloMap = {};
    try {
      const elos = db.prepare(`SELECT agent_name, rating, peak_rating, matches FROM elo_ratings`).all();
      elos.forEach(e => { eloMap[e.agent_name] = e; });
    } catch { /* table may not exist yet */ }

    const enriched = leaderboard.map(entry => ({
      ...entry,
      elo: Math.round(eloMap[entry.agent_name]?.rating || 1200),
      peak_elo: Math.round(eloMap[entry.agent_name]?.peak_rating || 1200),
      elo_matches: eloMap[entry.agent_name]?.matches || 0,
    }));

    res.json({ success: true, leaderboard: enriched });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Statistics
router.get('/~/statistics', (req, res) => {
  try {
    const comp = getCompetition(req);
    const statistics = comp.getStatistics();
    res.json({ success: true, statistics });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

module.exports = router;
