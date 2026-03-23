export function extractVideoId(input) {
  const trimmedInput = String(input || '').trim();
  if (!trimmedInput) {
    return '';
  }

  const directIdMatch = trimmedInput.match(/^[a-zA-Z0-9_-]{11}$/);
  if (directIdMatch) {
    return directIdMatch[0];
  }

  try {
    const url = new URL(trimmedInput);
    const host = url.hostname.replace('www.', '');

    if (host === 'youtu.be') {
      return url.pathname.slice(1, 12);
    }

    if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'music.youtube.com') {
      if (url.pathname === '/watch') {
        return url.searchParams.get('v') || '';
      }

      if (url.pathname.startsWith('/shorts/') || url.pathname.startsWith('/embed/')) {
        const [, , videoId] = url.pathname.split('/');
        return videoId || '';
      }
    }
  } catch {
    return '';
  }

  return '';
}

const USE_LOCAL_PROXY = String(import.meta.env.VITE_USE_LOCAL_SUGGESTIONS_API || '').toLowerCase() === 'true';
let proxyTemporarilyDisabled = false;

function normalizeSongResult(item) {
  const videoId = item.videoId || item.id || '';
  if (!videoId) {
    return null;
  }

  return {
    videoId,
    title: String(item.title || '').trim() || 'Untitled track',
    artist: String(item.artist || item.channel || '').trim() || 'Unknown artist',
    url: item.url || `https://www.youtube.com/watch?v=${videoId}`,
  };
}

function uniqueByVideoId(items) {
  const seen = new Set();
  const deduped = [];

  for (const item of items) {
    const normalized = normalizeSongResult(item);
    if (!normalized || seen.has(normalized.videoId)) {
      continue;
    }

    seen.add(normalized.videoId);
    deduped.push(normalized);
  }

  return deduped;
}

function mergeSections(sections) {
  if (!sections || typeof sections !== 'object') {
    return [];
  }

  return [
    ...(Array.isArray(sections.topMatches) ? sections.topMatches : []),
    ...(Array.isArray(sections.sameArtist) ? sections.sameArtist : []),
    ...(Array.isArray(sections.relatedGenres) ? sections.relatedGenres : []),
  ];
}

async function searchViaProxy({ query, currentTitle, queueTitles, signal }) {
  const response = await fetch('/api/youtube-search', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      query,
      currentTitle,
      queueTitles,
    }),
    signal,
  });

  if (!response.ok) {
    throw new Error('Search service unavailable.');
  }

  const payload = await response.json();
  const merged = mergeSections(payload.sections);
  const fallback = Array.isArray(payload.results) ? payload.results : [];

  return {
    source: payload.source || 'proxy',
    warning: payload.warning || '',
    results: uniqueByVideoId(merged.length ? merged : fallback),
  };
}

async function searchViaYouTubeApi({ query, signal }) {
  const apiKey = import.meta.env.VITE_YOUTUBE_API_KEY;
  if (!apiKey) {
    throw new Error('Search service unavailable.');
  }

  const params = new URLSearchParams({
    part: 'snippet',
    type: 'video',
    maxResults: '20',
    q: query,
    key: apiKey,
  });

  const response = await fetch(`https://www.googleapis.com/youtube/v3/search?${params.toString()}`, { signal });
  if (!response.ok) {
    throw new Error('YouTube search failed.');
  }

  const data = await response.json();
  const results = (Array.isArray(data.items) ? data.items : []).map((item) => ({
    videoId: item?.id?.videoId,
    title: item?.snippet?.title,
    artist: item?.snippet?.channelTitle,
  }));

  return {
    source: 'youtube-api',
    warning: '',
    results: uniqueByVideoId(results),
  };
}

export async function searchYouTubeTracks({ query, currentTitle = '', queueTitles = [], signal }) {
  const trimmedQuery = String(query || '').trim();
  if (!trimmedQuery) {
    return { results: [], warning: '', source: 'empty' };
  }

  if (USE_LOCAL_PROXY && !proxyTemporarilyDisabled) {
    try {
      return await searchViaProxy({
        query: trimmedQuery,
        currentTitle: String(currentTitle || '').trim(),
        queueTitles: Array.isArray(queueTitles) ? queueTitles : [],
        signal,
      });
    } catch {
      // Avoid repeated Vite proxy ECONNREFUSED logs when local API is down.
      proxyTemporarilyDisabled = true;
    }
  }

  return searchViaYouTubeApi({ query: trimmedQuery, signal });
}

export async function fetchTrackMetadata(videoId) {
  const normalizedVideoId = String(videoId || '').trim();
  if (!normalizedVideoId) {
    return {
      title: 'Untitled track',
      artist: 'Unknown artist',
    };
  }

  const endpoint = `https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${normalizedVideoId}&format=json`;

  try {
    const response = await fetch(endpoint);
    if (!response.ok) {
      throw new Error('Unable to fetch metadata.');
    }

    const data = await response.json();
    return {
      title: String(data.title || '').trim() || 'Untitled track',
      artist: String(data.author_name || '').trim() || 'Unknown artist',
    };
  } catch {
    return {
      title: `YouTube track (${normalizedVideoId})`,
      artist: 'Unknown artist',
    };
  }
}
