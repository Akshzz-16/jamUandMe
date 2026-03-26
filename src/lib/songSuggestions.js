const TITLE_NOISE_PATTERNS = [
  /\b(official\s+(music\s+)?video|official\s+audio|lyrics?|lyric\s+video|audio|video|visualizer|hd|4k|hq)\b/gi,
  /\b(remastered|remaster(ed)?\s*\d{0,4}|album\s+version|radio\s+edit|clean|explicit)\b/gi,
  /\b(live|performance|session|version|edit|mix)\b/gi,
  /\(([^)]*)\)/g,
  /\[([^\]]*)\]/g,
  /\{([^}]*)\}/g,
];
const ARTIST_SPLIT_PATTERN = /\b(ft\.?|feat\.?|featuring|with|x|&|,|\+|\||\/|-)\b/i;

const SUGGESTION_LIBRARY = [
  { id: 'blinding-lights', title: 'Blinding Lights', artist: 'The Weeknd', genres: ['pop', 'synth-pop'], videoId: '4NRXx6U8ABQ' },
  { id: 'save-your-tears', title: 'Save Your Tears', artist: 'The Weeknd', genres: ['pop', 'synth-pop'], videoId: 'XXYlFuWEuKI' },
  { id: 'levitating', title: 'Levitating', artist: 'Dua Lipa', genres: ['pop', 'dance'], videoId: 'TUVcZfQe-Kw' },
  { id: 'dont-start-now', title: 'Don\'t Start Now', artist: 'Dua Lipa', genres: ['pop', 'dance'], videoId: 'oygrmJFKYZY' },
  { id: 'as-it-was', title: 'As It Was', artist: 'Harry Styles', genres: ['pop'], videoId: 'H5v3kku4y6Q' },
  { id: 'watermelon-sugar', title: 'Watermelon Sugar', artist: 'Harry Styles', genres: ['pop'], videoId: 'E07s5ZYygMg' },
  { id: 'heat-waves', title: 'Heat Waves', artist: 'Glass Animals', genres: ['indie', 'pop'], videoId: 'mRD0-GxqHVo' },
  { id: 'believer', title: 'Believer', artist: 'Imagine Dragons', genres: ['rock', 'pop'], videoId: '7wtfhZwyrcc' },
  { id: 'bones', title: 'Bones', artist: 'Imagine Dragons', genres: ['rock', 'pop'], videoId: 'TO-_3tck2tg' },
  { id: 'starboy', title: 'Starboy', artist: 'The Weeknd', genres: ['pop', 'r&b'], videoId: '34Na4j8AVgA' },
  { id: 'kesariya', title: 'Kesariya', artist: 'Arijit Singh', genres: ['bollywood', 'romantic'], videoId: 'BddP6PYo2gs' },
  { id: 'chaleya', title: 'Chaleya', artist: 'Arijit Singh', genres: ['bollywood', 'romantic'], videoId: 'VAdGW7QDJiU' },
  { id: 'tum-hi-ho', title: 'Tum Hi Ho', artist: 'Arijit Singh', genres: ['bollywood', 'romantic'], videoId: 'IJq0yyWug1k' },
  { id: 'what-jhumka', title: 'What Jhumka?', artist: 'Arijit Singh', genres: ['bollywood', 'dance'], videoId: '87JIOAX3njM' },
  { id: 'satranga', title: 'Satranga', artist: 'Arijit Singh', genres: ['bollywood', 'romantic'], videoId: 'HrnrqYxYrbk' },
  { id: 'brown-munde', title: 'Brown Munde', artist: 'AP Dhillon', genres: ['punjabi', 'hip hop'], videoId: 'VNs_cCtdbPc' },
  { id: 'excuses', title: 'Excuses', artist: 'AP Dhillon', genres: ['punjabi', 'pop'], videoId: 'vX2cDW8LUWk' },
  { id: 'summer-high', title: 'Summer High', artist: 'AP Dhillon', genres: ['punjabi', 'pop'], videoId: 'bYuI23R0tmk' },
  { id: 'pasoori', title: 'Pasoori', artist: 'Ali Sethi', genres: ['sufi', 'folk'], videoId: '5Eqb_-j3FDA' },
  { id: 'kana-yaari', title: 'Kana Yaari', artist: 'Kaifi Khalil', genres: ['folk', 'sufi'], videoId: 'zQDAi8tI-cU' },
  { id: 'kahani-suno', title: 'Kahani Suno 2.0', artist: 'Kaifi Khalil', genres: ['sufi', 'romantic'], videoId: '_51KXfwcPMs' },
  { id: 'stay', title: 'STAY', artist: 'The Kid LAROI', genres: ['pop'], videoId: 'kTJczUoc26U' },
  { id: 'bad-habits', title: 'Bad Habits', artist: 'Ed Sheeran', genres: ['pop', 'dance'], videoId: 'orJSJGHjBLI' },
  { id: 'shivers', title: 'Shivers', artist: 'Ed Sheeran', genres: ['pop'], videoId: 'Il0S8BoucSA' },
  { id: 'anti-hero', title: 'Anti-Hero', artist: 'Taylor Swift', genres: ['pop'], videoId: 'b1kbLwvqugk' },
  { id: 'cruel-summer', title: 'Cruel Summer', artist: 'Taylor Swift', genres: ['pop'], videoId: 'ic8j13piAhQ' },
  { id: 'golden-hour', title: 'golden hour', artist: 'JVKE', genres: ['pop'], videoId: 'PEM0Vs8jf1w' },
  { id: 'sunflower', title: 'Sunflower', artist: 'Post Malone', genres: ['pop', 'hip hop'], videoId: 'ApXoWvfEYVU' },
  { id: 'industry-baby', title: 'INDUSTRY BABY', artist: 'Lil Nas X', genres: ['hip hop', 'pop'], videoId: 'UTHLKHL_whs' },
  { id: 'ojan', title: 'Ojan', artist: 'Karan Aujla', genres: ['punjabi', 'pop'], videoId: '6MgsHSAcI9k' },
  { id: 'softly', title: 'Softly', artist: 'Karan Aujla', genres: ['punjabi', 'pop'], videoId: 'cWMxCE2HTag' },
  { id: 'tauba-tauba', title: 'Tauba Tauba', artist: 'Karan Aujla', genres: ['punjabi', 'dance'], videoId: 'nJZcbidTutE' },
].map((item) => ({
  ...item,
  url: `https://www.youtube.com/watch?v=${item.videoId}`,
  thumbnail: `https://i.ytimg.com/vi/${item.videoId}/hqdefault.jpg`,
}));

export function normalizeGenreSeed(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s&-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeSongTitle(value) {
  let normalized = String(value || '').toLowerCase();
  for (const pattern of TITLE_NOISE_PATTERNS) {
    normalized = normalized.replace(pattern, ' ');
  }

  return normalizeGenreSeed(normalized);
}

export function normalizeSongArtist(value) {
  const primaryArtist = String(value || '').split(ARTIST_SPLIT_PATTERN)[0] || '';
  return normalizeGenreSeed(primaryArtist);
}

export function buildCanonicalSongKey(item) {
  return `${normalizeSongTitle(item?.title || '')}::${normalizeSongArtist(item?.artist || item?.channel || '')}`;
}

function uniqueBySongKey(items) {
  const seen = new Set();
  return items.filter((item) => {
    const songKey = buildCanonicalSongKey(item);
    if (!songKey || seen.has(songKey)) {
      return false;
    }

    seen.add(songKey);
    return true;
  });
}

export function getSuggestionLibrary() {
  return SUGGESTION_LIBRARY;
}

export function fetchYouTubeResults({ query, currentTitle = '', queueTitles = [], count = 18 }) {
  const normalizedQuery = normalizeGenreSeed(query);
  const blockedSongKeys = new Set(
    [currentTitle, ...queueTitles]
      .map((title) => buildCanonicalSongKey({ title, artist: '' }))
      .filter(Boolean),
  );

  return uniqueBySongKey(
    SUGGESTION_LIBRARY
      .map((item) => {
        const genreScore = item.genres.filter((genre) => normalizedQuery.includes(normalizeGenreSeed(genre))).length * 10;
        const titleScore = normalizeGenreSeed(item.title).includes(normalizedQuery) ? 5 : 0;
        const artistScore = normalizeGenreSeed(item.artist).includes(normalizedQuery) ? 4 : 0;
        return {
          ...item,
          score: genreScore + titleScore + artistScore,
        };
      })
      .filter((item) => !blockedSongKeys.has(buildCanonicalSongKey(item)))
      .sort((left, right) => right.score - left.score || left.title.localeCompare(right.title))
      .slice(0, count),
  );
}

export function categorizeYouTubeResults({ query, results }) {
  const normalizedQuery = normalizeGenreSeed(query);
  const genreTokens = normalizedQuery.split(' ').filter(Boolean);
  const topMatches = [];
  const sameArtist = [];
  const relatedGenres = [];

  for (const item of uniqueBySongKey(results || [])) {
    const title = normalizeGenreSeed(item.title);
    const artist = normalizeGenreSeed(item.artist);
    const genres = (item.genres || []).map((genre) => normalizeGenreSeed(genre));

    if (genreTokens.some((token) => genres.some((genre) => genre.includes(token)))) {
      relatedGenres.push(item);
    } else if (genreTokens.some((token) => artist.includes(token))) {
      sameArtist.push(item);
    } else if (genreTokens.some((token) => title.includes(token))) {
      topMatches.push(item);
    } else {
      topMatches.push(item);
    }
  }

  return {
    topMatches: topMatches.slice(0, 6),
    sameArtist: sameArtist.slice(0, 6),
    relatedGenres: relatedGenres.slice(0, 6),
  };
}

export function buildFallbackSongSuggestions({ genreSeed = '', artistSeed = '', currentTitle = '', queueTitles = [], count = 5 }) {
  const normalizedGenre = normalizeGenreSeed(genreSeed);
  const normalizedArtist = normalizeGenreSeed(artistSeed);
  const blockedSongKeys = new Set(
    [currentTitle, ...queueTitles]
      .map((title) => buildCanonicalSongKey({ title, artist: '' }))
      .filter(Boolean),
  );

  const ranked = SUGGESTION_LIBRARY
    .map((item) => {
      const genreScore = item.genres.filter((genre) => normalizedGenre && normalizeGenreSeed(genre).includes(normalizedGenre)).length * 12;
      const partialGenreScore = item.genres.filter((genre) => normalizedGenre.split(' ').some((token) => normalizeGenreSeed(genre).includes(token))).length * 6;
      const artistScore = normalizedArtist && normalizeSongArtist(item.artist) === normalizeSongArtist(artistSeed) ? 3 : 0;
      return {
        ...item,
        score: genreScore + partialGenreScore + artistScore,
        reason: normalizedGenre
          ? `Fresh ${genreSeed} pick with a similar vibe.`
          : (normalizedArtist ? `Another track related to ${artistSeed}.` : 'Recommended for this room.'),
      };
    })
    .filter((item) => !blockedSongKeys.has(buildCanonicalSongKey(item)))
    .sort((left, right) => right.score - left.score || left.title.localeCompare(right.title));

  return uniqueBySongKey(ranked).slice(0, count);
}


