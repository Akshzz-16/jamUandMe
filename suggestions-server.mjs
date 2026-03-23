import http from 'node:http';
import {
  buildFallbackSongSuggestions,
  categorizeYouTubeResults,
  fetchYouTubeResults,
  getSuggestionLibrary,
  normalizeGenreSeed,
} from './src/lib/songSuggestions.js';

const PORT = Number(process.env.SONG_SUGGESTION_PORT) || 8787;
const MODEL = process.env.OPENAI_MODEL || 'gpt-4o-mini';
const OPENAI_API_KEY = process.env.OPENAI_API_KEY || '';
const OPENAI_BASE_URL = process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1';
const YOUTUBE_API_KEY = process.env.YOUTUBE_API_KEY || '';
const YOUTUBE_SEARCH_API_URL = process.env.YOUTUBE_SEARCH_API_URL || 'https://www.googleapis.com/youtube/v3/search';

function readJsonBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];

    request.on('data', (chunk) => {
      chunks.push(chunk);
    });

    request.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');

      if (!raw) {
        resolve({});
        return;
      }

      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON body.'));
      }
    });

    request.on('error', () => {
      reject(new Error('Unable to read request body.'));
    });
  });
}

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
  });
  response.end(JSON.stringify(payload));
}

function parseQueueTitles(value) {
  return Array.isArray(value)
    ? value.map((item) => String(item || '').trim()).filter(Boolean)
    : [];
}

function normalizeYouTubeItems(items, queryTokens = []) {
  return (Array.isArray(items) ? items : [])
    .map((item) => {
      const videoId = item?.id?.videoId;
      if (!videoId) {
        return null;
      }

      const title = String(item?.snippet?.title || '').trim();
      const channel = String(item?.snippet?.channelTitle || '').trim();
      const thumbnail = item?.snippet?.thumbnails?.medium?.url
        || item?.snippet?.thumbnails?.high?.url
        || item?.snippet?.thumbnails?.default?.url
        || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
      const haystack = `${title} ${channel}`.toLowerCase();

      let score = 0;
      for (const token of queryTokens) {
        if (haystack.includes(token)) {
          score += 5;
        }
      }

      return {
        id: videoId,
        videoId,
        title: title || 'Untitled video',
        channel: channel || 'Unknown channel',
        artist: channel || 'Unknown channel',
        genres: [],
        thumbnail,
        url: `https://www.youtube.com/watch?v=${videoId}`,
        score,
      };
    })
    .filter(Boolean);
}

async function searchYouTube(query, { currentTitle = '', queueTitles = [], count = 18 } = {}) {
  if (!YOUTUBE_API_KEY) {
    return null;
  }

  const params = new URLSearchParams({
    part: 'snippet',
    type: 'video',
    q: query,
    maxResults: String(Math.min(Math.max(count, 1), 25)),
    key: YOUTUBE_API_KEY,
    safeSearch: 'none',
  });

  const response = await fetch(`${YOUTUBE_SEARCH_API_URL}?${params.toString()}`);
  if (!response.ok) {
    throw new Error(`YouTube search failed with status ${response.status}.`);
  }

  const data = await response.json();
  const queryTokens = String(query || '')
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  const blockedTitles = new Set(
    [currentTitle, ...queueTitles]
      .map((value) => normalizeGenreSeed(value))
      .filter(Boolean),
  );

  return normalizeYouTubeItems(data?.items, queryTokens)
    .filter((item) => !blockedTitles.has(normalizeGenreSeed(item.title)))
    .sort((left, right) => right.score - left.score || left.title.localeCompare(right.title));
}

function buildPrompt({ genreSeed, currentTitle, queueTitles, refreshToken }) {
  const catalog = getSuggestionLibrary()
    .map((item) => `${item.id} | ${item.title} | ${item.artist} | ${item.genres.join(', ')}`)
    .join('\n');

  return [
    'You are a music assistant for a shared listening room.',
    'Choose five unique songs from the provided catalog.',
    'Match the room genre or vibe, avoid songs already in the current context, and vary the list when a refresh token changes.',
    'Return JSON only with this shape: {"suggestions":[{"id":"catalog-id","reason":"short reason"}]}',
    `Genre or vibe: ${genreSeed || 'current room vibe'}`,
    `Current song: ${currentTitle || 'none'}`,
    `Recent queue titles: ${queueTitles.length ? queueTitles.join(' | ') : 'none'}`,
    `Refresh token: ${refreshToken || 'none'}`,
    'Catalog:',
    catalog,
  ].join('\n');
}

function parseOpenAiResponse(content) {
  if (!content) {
    return [];
  }

  const trimmed = String(content).trim();
  const match = trimmed.match(/\{[\s\S]*\}/);

  if (!match) {
    return [];
  }

  try {
    const parsed = JSON.parse(match[0]);
    return Array.isArray(parsed.suggestions) ? parsed.suggestions : [];
  } catch {
    return [];
  }
}

async function generateAiSuggestions(input) {
  if (!OPENAI_API_KEY) {
    return null;
  }

  const prompt = buildPrompt(input);
  const response = await fetch(`${OPENAI_BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${OPENAI_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: MODEL,
      temperature: 0.8,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: 'Return JSON only.' },
        { role: 'user', content: prompt },
      ],
    }),
  });

  if (!response.ok) {
    throw new Error(`OpenAI request failed with status ${response.status}.`);
  }

  const data = await response.json();
  const content = data?.choices?.[0]?.message?.content || '';
  const suggestions = parseOpenAiResponse(content);
  const catalogById = new Map(getSuggestionLibrary().map((item) => [item.id, item]));
  const blockedTitles = new Set(
    [input.currentTitle, ...(input.queueTitles || [])]
      .map((value) => normalizeGenreSeed(value))
      .filter(Boolean),
  );

  return suggestions
    .map((item) => {
      const catalogItem = catalogById.get(item.id);
      if (!catalogItem) {
        return null;
      }

      if (blockedTitles.has(normalizeGenreSeed(catalogItem.title))) {
        return null;
      }

      return {
        id: catalogItem.id,
        title: catalogItem.title,
        artist: catalogItem.artist,
        videoId: catalogItem.videoId,
        url: catalogItem.url,
        thumbnail: catalogItem.thumbnail,
        reason: String(item.reason || `Matches the ${input.genreSeed || 'room'} vibe.`),
      };
    })
    .filter(Boolean)
    .slice(0, 5);
}

async function handleSongSuggestions(request, response) {
  const body = await readJsonBody(request);
  const genreSeed = String(body.genreSeed || '').trim();
  const currentTitle = String(body.currentTitle || '').trim();
  const queueTitles = parseQueueTitles(body.queueTitles);
  const refreshToken = String(body.refreshToken || '').trim();

  const aiSuggestions = await generateAiSuggestions({
    genreSeed,
    currentTitle,
    queueTitles,
    refreshToken,
  });

  const suggestions = aiSuggestions || buildFallbackSongSuggestions({
    genreSeed,
    currentTitle,
    queueTitles,
    refreshToken,
    count: 5,
  });

  sendJson(response, 200, {
    source: aiSuggestions ? 'openai' : 'fallback',
    genreSeed,
    refreshedAt: Date.now(),
    suggestions,
  });
}

async function handleYouTubeSearch(request, response) {
  const body = await readJsonBody(request);
  const query = String(body.query || '').trim();
  const currentTitle = String(body.currentTitle || '').trim();
  const queueTitles = parseQueueTitles(body.queueTitles);
  if (!query) {
    sendJson(response, 200, {
      source: 'empty-query',
      query: '',
      results: [],
      sections: { topMatches: [], sameArtist: [], relatedGenres: [] },
    });
    return;
  }
  const fallbackResults = fetchYouTubeResults({
    query,
    currentTitle,
    queueTitles,
    count: 18,
  });

  try {
    const liveResults = await searchYouTube(query, {
      currentTitle,
      queueTitles,
      count: 18,
    });

    if (!liveResults) {
      const fallbackSections = categorizeYouTubeResults({ query, results: fallbackResults });
      sendJson(response, 200, {
        source: 'mock-youtube',
        query,
        results: fallbackResults,
        sections: fallbackSections,
        warning: 'YOUTUBE_API_KEY is not configured. Using local fallback.',
      });
      return;
    }

    const liveSections = categorizeYouTubeResults({ query, results: liveResults });
    sendJson(response, 200, {
      source: 'youtube-live',
      query,
      results: liveResults,
      sections: liveSections,
    });
  } catch (error) {
    const fallbackSections = categorizeYouTubeResults({ query, results: fallbackResults });
    sendJson(response, 200, {
      source: 'mock-youtube',
      query,
      results: fallbackResults,
      sections: fallbackSections,
      warning: error.message,
    });
  }
}

const server = http.createServer(async (request, response) => {
  if (request.method === 'OPTIONS') {
    sendJson(response, 204, {});
    return;
  }

  if (request.method !== 'POST') {
    sendJson(response, 405, { error: 'Method not allowed' });
    return;
  }

  try {
    if (request.url === '/api/song-suggestions') {
      await handleSongSuggestions(request, response);
      return;
    }

    if (request.url === '/api/youtube-search') {
      await handleYouTubeSearch(request, response);
      return;
    }

    sendJson(response, 404, { error: 'Not found' });
  } catch (error) {
    if (request.url === '/api/song-suggestions') {
      const suggestions = buildFallbackSongSuggestions({
        genreSeed: '',
        currentTitle: '',
        queueTitles: [],
        refreshToken: Date.now().toString(),
        count: 5,
      });

      sendJson(response, 200, {
        source: 'fallback',
        genreSeed: '',
        refreshedAt: Date.now(),
        suggestions,
        warning: error.message,
      });
      return;
    }

    sendJson(response, 500, {
      error: 'Request failed',
      message: error.message,
    });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Song suggestion API running on http://127.0.0.1:${PORT}`);
});
