const axios = require('axios');
const logger = require('./logger');

const SEARXNG_URL = process.env.SEARXNG_URL || 'http://searxng:8080';
const SEARCH_TIMEOUT = parseInt(process.env.SEARCH_TIMEOUT) || 10000;
const MAX_RESULTS = parseInt(process.env.SEARCH_MAX_RESULTS) || 3;

async function search(query, options = {}) {
  const { categories = 'general', maxResults = MAX_RESULTS, agent = null } = options;

  try {
    const response = await axios.get(`${SEARXNG_URL}/search`, {
      params: {
        q: query,
        format: 'json',
        categories,
        language: 'en',
        pageno: 1,
      },
      timeout: SEARCH_TIMEOUT,
    });

    const results = (response.data.results || []).slice(0, maxResults).map(r => ({
      title: r.title || '',
      url: r.url || '',
      content: (r.content || '').slice(0, 150),
      engine: r.engine || '',
    }));

    logger.info('search', 'query_complete', {
      agent,
      query: query.slice(0, 80),
      resultCount: results.length,
    });

    return results;
  } catch (err) {
    logger.error('search', 'query_failed', {
      agent,
      query: query.slice(0, 80),
      error: err.message,
    });
    return [];
  }
}

// Fetch full article content via Jina Reader (free, no API key)
async function deepFetch(url, maxChars = 2000) {
  try {
    const response = await axios.get(`https://r.jina.ai/${url}`, {
      timeout: 8000,
      headers: { 'Accept': 'text/plain' },
    });
    const content = typeof response.data === 'string' ? response.data : '';
    return content.slice(0, maxChars);
  } catch {
    return null;
  }
}

// Build a concise search context string for injection into LLM prompts
// If Jina Reader is available, enriches the top result with full article content
async function formatSearchContext(results) {
  if (!results || results.length === 0) return '';

  // Try to deep-fetch the top result for richer context
  let deepContent = null;
  if (results[0]?.url) {
    deepContent = await deepFetch(results[0].url, 1500);
  }

  const lines = results.map((r, i) => {
    if (i === 0 && deepContent) {
      return `[${i + 1}] ${r.title}\n    ${deepContent}\n    Source: ${r.url}`;
    }
    return `[${i + 1}] ${r.title}\n    ${r.content}\n    Source: ${r.url}`;
  });

  return `\n\nREAL-TIME WEB RESEARCH:\n${lines.join('\n\n')}`;
}

// Extract a good search query from the competition prompt
function buildSearchQuery(prompt) {
  // Strip instruction-style prefixes, keep the core question
  return prompt
    .replace(/^(explain|describe|write|create|design|compare|what are|list)\s+/i, '')
    .slice(0, 120)
    .trim();
}

async function isHealthy() {
  try {
    await axios.get(`${SEARXNG_URL}/`, { timeout: 3000 });
    return true;
  } catch {
    return false;
  }
}

module.exports = { search, formatSearchContext, buildSearchQuery, isHealthy, SEARXNG_URL };
